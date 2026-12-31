#!/usr/bin/env python3
"""Summarize optional renderer profiling from the Win11 native G3 harness.

This analysis uses Chrome Trace and CDP CPU clocks. It does not replace the
separate Win32 input-to-desktop-frame measurement or adjudicate its gates.
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from dataclasses import dataclass
from decimal import Decimal
from itertools import accumulate
import json
import math
from pathlib import Path
import re


SIZES = (10_000, 100_000)
EXPECTED_SOURCE = '9335569d84d7050b701b625eac5a91b51157cf62'
OPEN_MARKS = (
    'g3:dialog:begin', 'g3:dialog:end', 'g3:ipc:begin', 'g3:ipc:end',
    'g3:dom:open:commit', 'g3:frame:open',
)
OPEN_EXTRA = ('g3:ipc:headers', 'g3:ipc:body:begin', 'g3:raf:first:open')
EDIT_MARKS = tuple(
    name for trial in range(1, 4)
    for name in (f'g3:input:{trial}', f'g3:dom:edit:{trial}', f'g3:frame:edit:{trial}')
)
EDIT_EXTRA = tuple(
    name for trial in range(1, 4)
    for name in (f'g3:key:{trial}', f'g3:input:applied:{trial}', f'g3:raf:first:edit:{trial}')
)
ADDITIONAL_MARK = re.compile(r'^g3:(?:clock|react:commit):\d+$')
MARK_PHASES = {'R', 'I', 'i', 'n', 'b'}
CATEGORIES = ('paint', 'layout', 'renderCommit', 'gc', 'javascript', 'otherMain')
PAINT = {'PrePaint', 'Paint', 'PaintImage', 'PaintSetup'}
LAYOUT = {'Layout', 'UpdateLayoutTree', 'RecalculateStyles', 'RecalculateStyle'}
RENDER_COMMIT = {'CompositeLayers', 'Commit'}
JAVASCRIPT = {
    'FunctionCall', 'EvaluateScript', 'EvaluateModule', 'CompileScript',
    'v8.execute', 'V8.Execute', 'V8.RunMicrotasks', 'RunMicrotasks',
}
REACT_SOURCE = re.compile(r'(?:^|/)node_modules/(?:\.vite/deps/)?react(?:-dom|-reconciler)?(?:[/_.?]|$)')
REACT_FRAME = re.compile(
    r'^(?:renderWithHooks(?:Again)?|commitHookEffectList(?:Mount|Unmount)|'
    r'performConcurrentWorkOnRoot|performSyncWorkOnRoot|'
    r'commitPassiveMountOnFiber|ReactDOM\.[\w$]+)$'
)


@dataclass(frozen=True)
class Interval:
    name: str
    begin: str
    end: str


def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def ms(microseconds):
    return round(microseconds / 1_000, 3)


def read_json(path):
    try:
        with path.open(encoding='utf-8-sig') as source:
            return json.load(source), None
    except FileNotFoundError:
        return None, 'missing file'
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        return None, f'unreadable JSON: {error}'


def trace_events(path):
    # CDP can emit large traces including other processes. Stream the event
    # array so Python only retains marks and the selected thread's slices.
    decoder = json.JSONDecoder()
    with path.open(encoding='utf-8-sig') as source:
        buffer, cursor, eof = '', 0, False

        def extend():
            nonlocal buffer, cursor, eof
            part = source.read(1024 * 1024)
            if part:
                buffer, cursor = buffer[cursor:] + part, 0
            else:
                eof = True

        def peek():
            nonlocal cursor
            while True:
                while cursor < len(buffer) and buffer[cursor] in ' \t\r\n':
                    cursor += 1
                if cursor < len(buffer):
                    return buffer[cursor]
                if eof:
                    return ''
                extend()

        def expect(character):
            nonlocal cursor
            if peek() != character:
                raise ValueError(f'expected {character!r} in trace JSON')
            cursor += 1

        def value():
            nonlocal cursor
            peek()
            while True:
                try:
                    item, end = decoder.raw_decode(buffer, cursor)
                except json.JSONDecodeError:
                    if eof:
                        raise
                    extend()
                    continue
                if end == len(buffer) and not eof:
                    extend()
                    continue
                if type(item) in (int, float) and not eof and buffer[end:end + 1] in ('.', 'e', 'E'):
                    extend()
                    continue
                cursor = end
                return item

        expect('{')
        found = False
        while peek() != '}':
            key = value()
            if not isinstance(key, str):
                raise ValueError('expected a property name in trace JSON')
            expect(':')
            if key == 'traceEvents':
                if found:
                    raise ValueError('duplicate traceEvents array')
                found = True
                expect('[')
                if peek() != ']':
                    while True:
                        yield value()
                        if peek() == ']':
                            break
                        expect(',')
                expect(']')
            else:
                value()
            if peek() == '}':
                break
            expect(',')
            if peek() == '}':
                raise ValueError('unexpected trailing comma in trace JSON')
        expect('}')
        if not found:
            raise ValueError('expected traceEvents array')
        if peek():
            raise ValueError('unexpected data after trace JSON')


def thread_key(event):
    pid, tid = event.get('pid'), event.get('tid')
    return (pid, tid) if type(pid) is int and type(tid) is int else None


def trace_clock(events, required, optional):
    metadata = {}
    process_names = {}
    observed = defaultdict(lambda: defaultdict(set))
    for event in events:
        if not isinstance(event, dict):
            continue
        key = thread_key(event)
        if key is None:
            continue
        name, phase, stamp = event.get('name'), event.get('ph'), event.get('ts')
        if phase == 'M' and name in ('process_name', 'thread_name'):
            args = event.get('args')
            value = args.get('name') if isinstance(args, dict) else None
            if not isinstance(value, str):
                continue
            if name == 'thread_name':
                metadata[key] = value
            else:
                process_names[key[0]] = value
        if (isinstance(name, str) and isinstance(phase, str) and phase in MARK_PHASES
                and finite_number(stamp) and (name in optional or name in required or ADDITIONAL_MARK.fullmatch(name))):
            observed[key][name].add(stamp)

    # User timings identify the relevant WebView when several renderers exist.
    # Metadata corroborates the main thread and resolves ties, if possible.
    named_main = {key for key, name in metadata.items() if name in ('CrRendererMain', 'RendererMain')}
    mark_counts = {key: len(required.intersection(marks)) for key, marks in observed.items()}
    marked = {key for key, count in mark_counts.items() if count}
    candidates = named_main.intersection(marked) or marked or named_main or set(observed)
    if not candidates:
        return None, {}, 'renderer main thread not found'
    best_count = max(mark_counts.get(key, 0) for key in candidates)
    best = [key for key in candidates if mark_counts.get(key, 0) == best_count]
    if len(best) != 1:
        return None, {}, 'renderer main thread is ambiguous'
    pid, tid = best[0]
    key = pid, tid
    renderer = {
        'pid': pid, 'tid': tid, 'threadName': metadata.get(key),
        'processName': process_names.get(pid), 'marksOnThread': best_count,
        'identifiedBy': 'renderer main thread metadata' if key in named_main else 'user timing marks',
    }
    return renderer, observed.get(key, {}), None


def ordered_marks(marks, *names):
    stamps = [marks.get(name) for name in names]
    return all(stamp is not None for stamp in stamps) and stamps == sorted(stamps)


def requested_intervals(phase, marks):
    if phase == 'open':
        ipc = [Interval('ipc', 'g3:ipc:begin', 'g3:ipc:end')]
        if ordered_marks(marks, 'g3:ipc:begin', 'g3:ipc:headers', 'g3:ipc:body:begin', 'g3:ipc:end'):
            ipc = [
                Interval('ipcToResponseHeaders', 'g3:ipc:begin', 'g3:ipc:headers'),
                Interval('ipcHeadersToBodyDecode', 'g3:ipc:headers', 'g3:ipc:body:begin'),
                Interval('ipcBodyDecode', 'g3:ipc:body:begin', 'g3:ipc:end'),
            ]
        intervals = [
            Interval('dialog', 'g3:dialog:begin', 'g3:dialog:end'),
            Interval('preIpc', 'g3:dialog:end', 'g3:ipc:begin'),
            *ipc,
            Interval('ipcToDomCommit', 'g3:ipc:end', 'g3:dom:open:commit'),
            Interval('domCommitToSecondRaf', 'g3:dom:open:commit', 'g3:frame:open'),
        ]
        if any(marks.get(mark) is None for mark in ('g3:ipc:begin', 'g3:ipc:end')):
            # One marker alone does not establish a complete native command span.
            # Keep its raw value, but avoid reporting competing partial splits.
            intervals.append(Interval('dialogEndToDomCommitUnsplit', 'g3:dialog:end', 'g3:dom:open:commit'))
        return intervals
    intervals = []
    for trial in range(1, 4):
        key, before, applied, dom, raf = (
            f'g3:key:{trial}', f'g3:input:{trial}', f'g3:input:applied:{trial}',
            f'g3:dom:edit:{trial}', f'g3:frame:edit:{trial}',
        )
        if ordered_marks(marks, key, before):
            intervals.append(Interval(f'keydownToBeforeInput:{trial}', key, before))
        if ordered_marks(marks, before, applied, dom):
            intervals.extend((Interval(f'beforeInputToInputApplied:{trial}', before, applied),
                              Interval(f'inputAppliedToDom:{trial}', applied, dom)))
        else:
            intervals.append(Interval(f'inputToDom:{trial}', before, dom))
        intervals.append(Interval(f'domToSecondRaf:{trial}', dom, raf))
    return intervals


def elapsed_mark_ms(marks, *names):
    if not ordered_marks(marks, *names):
        return None
    return ms(marks[names[-1]] - marks[names[0]])


def derived_wall_ms(phase, marks):
    if phase == 'open':
        return {
            'ipc': elapsed_mark_ms(marks, 'g3:ipc:begin', 'g3:ipc:end'),
            'domToFirstRaf': elapsed_mark_ms(marks, 'g3:dom:open:commit', 'g3:raf:first:open'),
        }
    return {
        str(trial): {
            'beforeInputToDom': elapsed_mark_ms(marks, f'g3:input:{trial}', f'g3:dom:edit:{trial}'),
            'beforeInputToSecondRaf': elapsed_mark_ms(marks, f'g3:input:{trial}', f'g3:dom:edit:{trial}', f'g3:frame:edit:{trial}'),
            'domToFirstRaf': elapsed_mark_ms(marks, f'g3:dom:edit:{trial}', f'g3:raf:first:edit:{trial}'),
        }
        for trial in range(1, 4)
    }


def interval_windows(phase, marks):
    intervals = {}
    known = []
    ipc_unknown = phase == 'open' and any(
        marks.get(mark) is None for mark in ('g3:ipc:begin', 'g3:ipc:end'))
    for spec in requested_intervals(phase, marks):
        start, end = marks.get(spec.begin), marks.get(spec.end)
        result = {
            'beginMark': spec.begin, 'endMark': spec.end,
            'startUs': start, 'endUs': end, 'elapsedMs': None,
        }
        intervals[spec.name] = result
        if ipc_unknown and spec.name in ('preIpc', 'ipc', 'ipcToDomCommit'):
            result.update(status='unknown', reason='incomplete tz_open_document IPC marks')
        elif start is None or end is None:
            result.update(status='unknown', reason='missing or ambiguous mark')
        elif end < start:
            result.update(status='unknown', reason='marks are out of order')
        else:
            known.append((start, end, spec.name))

    known.sort()
    overlaps = set()
    for index, (start, end, name) in enumerate(known):
        for previous_start, previous_end, previous_name in known[:index]:
            if min(end, previous_end) > max(start, previous_start):
                overlaps.update((name, previous_name))
    between = []
    for start, end, name in known:
        if name in overlaps:
            intervals[name].update(status='unknown', reason='overlapping phase windows')
        else:
            intervals[name].update(status='measured', elapsedMs=ms(end - start))
            between.append((start, end, name))
    return intervals, between


def category(event):
    name = event.get('name')
    if not isinstance(name, str):
        return 'otherMain'
    if name in PAINT:
        return 'paint'
    if name in LAYOUT:
        return 'layout'
    if name in RENDER_COMMIT:
        return 'renderCommit'
    if name in ('MinorGC', 'MajorGC', 'BlinkGC') or name.startswith(('V8.GC', 'V8.GC_')):
        return 'gc'
    if name in JAVASCRIPT:
        return 'javascript'
    return 'otherMain'


def renderer_spans(events, renderer, lower, upper):
    key = renderer['pid'], renderer['tid']
    # Complete events are processed directly. Only begin/end events need sorting.
    spans = []
    begins_ends = []

    def add(start, end, kind):
        start, end = max(start, lower), min(end, upper)
        if end > start:
            spans.append((start, end, kind))

    for event in events:
        if not isinstance(event, dict) or thread_key(event) != key:
            continue
        phase, stamp = event.get('ph'), event.get('ts')
        if not finite_number(stamp):
            continue
        if phase == 'X':
            duration = event.get('dur')
            if finite_number(duration) and duration > 0:
                add(stamp, stamp + duration, category(event))
        elif phase in ('B', 'E'):
            begins_ends.append((stamp, event))

    stack = []
    unpaired_ends = 0
    for stamp, event in sorted(begins_ends, key=lambda item: item[0]):
        if event['ph'] == 'B':
            stack.append((stamp, category(event)))
        elif stack:
            start, kind = stack.pop()
            add(start, stamp, kind)
        else:
            unpaired_ends += 1
    return spans, {'completeSlicesInRange': len(spans), 'unpairedBegins': len(stack), 'unpairedEnds': unpaired_ends}


def exclusive_trace_ms(spans, start, end):
    changes = defaultdict(Counter)
    for left, right, kind in spans:
        left, right = max(start, left), min(end, right)
        if left < right:
            changes[left][kind] += 1
            changes[right][kind] -= 1
    # Partition each microsecond by the first active category in this order.
    # For example, JS wrappers never double-count nested Layout or Paint slices.
    current = Counter()
    total = Counter()
    previous = start
    for stamp, update in sorted(changes.items()):
        kind = next((name for name in CATEGORIES if current[name] > 0), 'unobserved')
        total[kind] += stamp - previous
        current.update(update)
        previous = stamp
    total['unobserved'] += end - previous
    return {name: ms(total[name]) for name in (*CATEGORIES, 'unobserved')}


def load_source_mapping(path, expected_source, nodes):
    payload, error = read_json(path)
    if not isinstance(payload, dict):
        return {}, {'status': 'unavailable', 'reason': error or 'expected symbolizer object'}
    sha, frames = payload.get('source_sha'), payload.get('frames')
    if (not isinstance(sha, str) or not re.fullmatch(r'[a-fA-F0-9]{40}', sha)
            or not sha.lower().startswith(expected_source) or not isinstance(frames, list)):
        return {}, {'status': 'unavailable', 'reason': 'expected source SHA and frames array', 'sourceSha': sha}
    generated = {node['id']: node.get('callFrame') for node in nodes
                 if isinstance(node, dict) and type(node.get('id')) is int}
    mapped, seen, duplicates = {}, set(), set()
    mismatches = 0
    for frame in frames:
        if not isinstance(frame, dict) or type(frame.get('id')) is not int:
            continue
        node_id = frame['id']
        if node_id in seen:
            duplicates.add(node_id)
        seen.add(node_id)
        if node_id not in generated or frame.get('frame') != generated[node_id]:
            mismatches += 1
            continue
        original = frame.get('original')
        if isinstance(original, dict) and isinstance(original.get('file'), str) and original['file']:
            file = original['file'].replace('\\', '/').removeprefix('./')
            line, column, identifier = (original.get(field) for field in ('line', 'column', 'identifier'))
            mapped[node_id] = (file, line if type(line) is int else None, column if type(column) is int else None,
                               identifier if isinstance(identifier, str) else None)
    for node_id in duplicates:
        mapped.pop(node_id, None)
    return mapped, {
        'status': 'matched-profile-frames' if mapped else 'no-matched-original-frames',
        'sourceSha': sha, 'mappedNodes': len(mapped), 'generatedFrameMismatches': mismatches,
        'duplicateNodeIds': len(duplicates),
    }


def cpu_frame(node, original=None):
    frame = node.get('callFrame') if isinstance(node, dict) else None
    if not isinstance(frame, dict):
        return '(unmapped)', '', None, None, 'unknown', None, None
    name, url = frame.get('functionName'), frame.get('url')
    name = name if isinstance(name, str) and name else '(anonymous)'
    url = url if isinstance(url, str) else ''
    line = frame.get('lineNumber') if type(frame.get('lineNumber')) is int else None
    column = frame.get('columnNumber') if type(frame.get('columnNumber')) is int else None
    normalized_url = url.replace('\\', '/').replace('/.vite/deps/react-dom_', '/.vite/deps/react-dom.')
    source = original[0] if original is not None else ''
    if REACT_SOURCE.search(source):
        kind, reason = 'react', 'source-mapped React package'
    elif source == 'src/App.tsx':
        kind, reason = 'appShell', None
    elif source == 'src/components/TexSourceEditor.tsx':
        kind, reason = 'texSourceEditor', None
    elif source.startswith('src/'):
        kind, reason = 'studioSource', None
    elif REACT_SOURCE.search(normalized_url):
        kind, reason = 'react', 'explicit React source URL'
    elif REACT_FRAME.fullmatch(name):
        kind, reason = 'react', 'explicit React function name'
    elif name == '(idle)':
        kind, reason = 'idle', None
    elif name == '(garbage collector)':
        kind, reason = 'gc', None
    elif name in ('(root)', '(program)'):
        kind, reason = 'runtime', None
    elif url:
        kind, reason = 'javascript', None
    else:
        kind, reason = 'unknown', None
    return name, url, line, column, kind, reason, original


def source_weights(counter, limit):
    return [{'file': source, 'sampleWeightMs': ms(weight)} for source, weight in counter.most_common(limit)]


def original_location(original):
    if original is None:
        return None
    return dict(zip(('file', 'line', 'column', 'identifier'), original))


def profile_summary(path, mapping_path, expected_source, intervals):
    payload, error = read_json(path)
    if error is not None:
        return {'status': 'unavailable', 'reason': error}
    if not isinstance(payload, dict):
        return {'status': 'unavailable', 'reason': 'expected a CDP CPU profile object'}
    profile = payload.get('profile', payload)
    if not isinstance(profile, dict):
        return {'status': 'unavailable', 'reason': 'expected profile properties'}
    nodes, samples, deltas = (profile.get(name) for name in ('nodes', 'samples', 'timeDeltas'))
    start, end = profile.get('startTime'), profile.get('endTime')
    if (not all(isinstance(item, list) for item in (nodes, samples, deltas))
            or not samples or len(samples) != len(deltas)
            or not all(type(sample) is int for sample in samples)
            or not all(finite_number(delta) for delta in deltas)):
        return {'status': 'unavailable', 'reason': 'invalid or empty nodes/samples/timeDeltas'}
    stamped = finite_number(start) and finite_number(end) and start <= end
    origin = start if stamped else 0
    timeline = [(origin + offset, sample) for offset, sample in zip(accumulate(deltas), samples)]
    negative_deltas = sum(delta < 0 for delta in deltas)
    if negative_deltas:
        # WebView2 can return small backward steps. Reconstruct the individual
        # timestamps before ordering them. Clipping deltas changes the clock.
        timeline.sort(key=lambda sample: sample[0])
    before_start = sum(stamp < origin for stamp, _ in timeline)
    final_stamp = timeline[-1][0]

    originals, mapping_status = load_source_mapping(mapping_path, expected_source, nodes)
    mapped = {node['id']: cpu_frame(node, originals.get(node['id'])) for node in nodes
              if isinstance(node, dict) and type(node.get('id')) is int}
    frame_weights, frame_counts = Counter(), Counter()
    category_weights, by_source = Counter(), Counter()
    by_window, by_window_source = defaultdict(Counter), defaultdict(Counter)
    previous = origin
    frame_missing = cpu_frame(None)
    observed_marks = [value for bounds in intervals for value in bounds[:2]]
    # Containment is only a sanity check, not independent clock synchronization.
    comparable = bool(stamped and not before_start and observed_marks and start <= min(observed_marks)
                      and max(observed_marks) <= end and final_stamp <= end)
    for stamp, node_id in timeline:
        if stamp < origin:
            continue
        delta = stamp - previous
        frame = mapped.get(node_id, frame_missing)
        kind, original = frame[4], frame[6]
        frame_weights[frame] += delta
        frame_counts[frame] += 1
        category_weights[kind] += delta
        if original is not None:
            by_source[original[0]] += delta
        if comparable:
            for lower, upper, name in intervals:
                overlap = min(stamp, upper) - max(previous, lower)
                if overlap > 0:
                    by_window[name][kind] += overlap
                    if original is not None:
                        by_window_source[name][original[0]] += overlap
        previous = stamp

    keys = ('react', 'appShell', 'texSourceEditor', 'studioSource', 'javascript', 'idle', 'gc', 'runtime', 'unknown')
    return {
        'status': 'sampled', 'startUs': start if stamped else None,
        'endUs': end if stamped else None, 'samples': len(samples),
        'lastSampleUs': final_stamp if stamped else None, 'sampleWeightMs': ms(previous - origin),
        'negativeTimeDeltas': negative_deltas, 'samplesBeforeStartExcluded': before_start,
        'sourceMapping': mapping_status,
        'byCategorySampleWeightMs': {key: ms(category_weights[key]) for key in keys},
        'topOriginalSources': source_weights(by_source, 20),
        'topLeafFrames': [
            {'functionName': name, 'url': url, 'lineNumberZeroBased': line,
             'columnNumberZeroBased': col, 'sampleWeightMs': ms(weight),
             'samples': frame_counts[frame], 'category': kind, 'reactBasis': reason,
             'original': original_location(original)}
            for frame, weight in frame_weights.most_common(30)
            for name, url, line, col, kind, reason, original in (frame,)
        ],
        'traceClockRelation': 'numeric-containment-only' if comparable else 'unverified',
        'tentativeIntervalSampleWeightMs': {
            name: {key: ms(by_window[name][key]) for key in keys} for _, _, name in intervals
        } if comparable else None,
        'tentativeIntervalTopOriginalSources': {
            name: source_weights(by_window_source[name], 10) for _, _, name in intervals
        } if comparable and originals else None,
    }


def qpc_ns(value):
    if isinstance(value, str) and re.fullmatch(r'[0-9]{1,24}', value):
        return int(value)
    return None


def trace_ns(timestamp_us):
    return int(Decimal(str(timestamp_us)) * 1_000)


def clock_alignment(clocks, marks, windows):
    brackets, unmatched, seen = [], [], set()
    stamps = [trace_ns(value) for value in marks.values() if value is not None]
    # WebView2 can expose whole-millisecond user timestamps even in trace JSON.
    quantization = 1_000_000 if stamps and all(stamp % 1_000_000 == 0 for stamp in stamps) else 1_000
    for clock in clocks if isinstance(clocks, list) else ():
        if not isinstance(clock, dict):
            continue
        name = clock.get('name')
        if not isinstance(name, str) or not re.fullmatch(r'g3:clock:\d+', name) or name in seen:
            return {'status': 'unavailable', 'reason': 'invalid or repeated clock mark name'}
        seen.add(name)
        stamp = marks.get(name)
        lo, hi = qpc_ns(clock.get('loQpcNs')), qpc_ns(clock.get('hiQpcNs'))
        if stamp is None or lo is None or hi is None or hi < lo:
            unmatched.append(name)
            continue
        offset_lo = lo - trace_ns(stamp) - quantization
        offset_hi = hi - trace_ns(stamp) + quantization
        brackets.append((stamp, lo, hi, offset_lo, offset_hi))
    result = {'matchedBrackets': len(brackets), 'unmatchedBrackets': unmatched,
              'markTimestampPaddingNs': quantization}
    if len(brackets) < 2 or not windows:
        return dict(result, status='unavailable', reason='insufficient matched bounds or phase windows')
    early, late = min(window[0] for window in windows), max(window[1] for window in windows)
    if min(bracket[0] for bracket in brackets) > early or max(bracket[0] for bracket in brackets) < late:
        return dict(result, status='unavailable', reason='matched clock marks do not enclose phase windows')
    lo, hi = max(bracket[3] for bracket in brackets), min(bracket[4] for bracket in brackets)
    if lo > hi:
        return dict(result, status='unavailable', reason='offset bounds do not intersect')
    return dict(result, status='bounded', qpcMinusTraceNs=[str(lo), str(hi)], widthMs=ms((hi - lo) / 1_000),
                calibrationQpcNs=[str(min(bracket[1] for bracket in brackets)),
                                  str(max(bracket[2] for bracket in brackets))])


def native_input_bounds(operation, phase, alignment, marks):
    if alignment['status'] != 'bounded':
        return None
    lo, hi = map(int, alignment['qpcMinusTraceNs'])
    first, last = map(int, alignment['calibrationQpcNs'])
    padding = alignment['markTimestampPaddingNs']

    def bounds(native_ns, target):
        stamp = marks.get(target)
        if native_ns is None or not first <= native_ns <= last or stamp is None:
            return None
        base = trace_ns(stamp) - native_ns
        lower = (base + lo - padding) // 1_000
        upper = -(-(base + hi + padding) // 1_000)
        return [ms(lower), ms(upper)] if upper >= 0 else None

    if phase == 'open':
        if not isinstance(operation, dict):
            return None
        native_ns = qpc_ns(operation.get('enterQpcNs'))
        return {target: bounds(native_ns, target) for target in (
            'g3:dialog:end', 'g3:ipc:begin', 'g3:ipc:headers', 'g3:ipc:end',
            'g3:dom:open:commit', 'g3:frame:open',
        )}
    if not isinstance(operation, list):
        return None
    results = {}
    for entry in operation:
        if not isinstance(entry, dict) or type(entry.get('index')) is not int or entry['index'] not in (1, 2, 3):
            continue
        index = entry['index']
        native_ns = qpc_ns(entry.get('inputQpcNs'))
        results[str(index)] = {target: bounds(native_ns, target) for target in (
            f'g3:key:{index}', f'g3:input:{index}', f'g3:input:applied:{index}',
            f'g3:dom:edit:{index}', f'g3:frame:edit:{index}',
        )}
    return results


def supplemental_summary(path, phase, marks, windows):
    payload, error = read_json(path)
    if not isinstance(payload, dict):
        return {'status': 'unavailable', 'reason': error or 'expected operation/clocks/renderer object'}
    alignment = clock_alignment(payload.get('clocks'), marks, windows)
    operation = payload.get('operation')
    renderer = payload.get('renderer')
    if not isinstance(renderer, dict):
        renderer = {}
    return {
        'status': 'available',
        'clockAlignment': alignment,
        'win32InputToRendererMarkBoundsMs': native_input_bounds(operation, phase, alignment, marks),
        'nativeOperation': operation,
        'probe': {key: renderer.get(key) for key in ('renderers', 'ipc', 'unexpectedInput')},
    }


def provenance(folder, expected_source):
    path = folder / 'launch.json'
    if not path.is_file() and folder.name == 'evidence':
        path = folder.parent / 'launch.json'
    payload, error = read_json(path)
    source = payload.get('sourceSha') if isinstance(payload, dict) else None
    exe = payload.get('exeSha256') if isinstance(payload, dict) else None
    exact_source = isinstance(source, str) and re.fullmatch(r'[a-fA-F0-9]{40}', source)
    return {
        'expectedSourceSha': expected_source,
        'launchSourceSha': source, 'launchExeSha256': exe,
        'matchesExpectedSourceSha': source.lower().startswith(expected_source) if exact_source else None,
        'launchStatus': error or ('source SHA missing or malformed' if not exact_source else 'launcher record'),
    }


def summarize_phase(folder, line_count, phase, expected_source):
    trace_path = folder / f'{line_count}-{phase}.trace.json'
    cpu_path = folder / f'{line_count}-{phase}.cpu.json'
    meta_path = folder / f'{line_count}-{phase}-meta.json'
    mapping_path = folder / f'{line_count}-{phase}.symbolized.json'
    required = OPEN_MARKS if phase == 'open' else EDIT_MARKS
    optional = OPEN_EXTRA if phase == 'open' else EDIT_EXTRA
    try:
        renderer, observed, trace_error = trace_clock(trace_events(trace_path), set(required), set(optional))
    except FileNotFoundError:
        renderer, observed, trace_error = None, {}, 'missing file'
    except (OSError, UnicodeError, ValueError) as error:
        renderer, observed, trace_error = None, {}, f'unreadable trace JSON: {error}'
    marks, ambiguous = {}, {}
    for name in dict.fromkeys((*required, *optional, *observed)):
        stamps = observed.get(name, set())
        marks[name] = next(iter(stamps)) if len(stamps) == 1 else None
        if len(stamps) > 1:
            ambiguous[name] = sorted(stamps)
    intervals, windows = interval_windows(phase, marks)
    trace_notes = None
    if renderer is not None and windows:
        try:
            spans, trace_notes = renderer_spans(trace_events(trace_path), renderer,
                                                min(entry[0] for entry in windows), max(entry[1] for entry in windows))
            react_commits = sorted((stamp, mark) for mark, stamp in marks.items()
                                   if mark.startswith('g3:react:commit:') and stamp is not None)
            for start, end, name in windows:
                intervals[name]['mainTraceMs'] = exclusive_trace_ms(spans, start, end)
                intervals[name]['reactCommitMarks'] = [mark for stamp, mark in react_commits if start <= stamp < end]
        except (OSError, UnicodeError, ValueError) as error:
            trace_error = f'unreadable trace JSON: {error}'
    profile = profile_summary(cpu_path, mapping_path, expected_source, windows)
    coverage = len(windows) > 0 or profile['status'] == 'sampled'
    complete = (trace_error is None and all(marks[mark] is not None for mark in required) and len(windows) == len(intervals)
                and profile['status'] == 'sampled')
    return {
        'status': 'measured' if complete else 'partial' if coverage else 'unavailable',
        'traceFile': trace_path.name, 'cpuFile': cpu_path.name, 'metaFile': meta_path.name,
        'symbolizedFile': mapping_path.name,
        'traceError': trace_error,
        'renderer': renderer, 'marksUs': marks, 'ambiguousMarksUs': ambiguous,
        'intervals': intervals, 'derivedWallMs': derived_wall_ms(phase, marks),
        'traceSliceHealth': trace_notes, 'cpuProfile': profile,
        'supplemental': supplemental_summary(meta_path, phase, marks, windows),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('evidence_dir', type=Path)
    parser.add_argument('--source-sha', default=EXPECTED_SOURCE, help='Expected Git SHA or prefix (default: 9335569)')
    parser.add_argument('--out', type=Path, help='Write JSON to this path instead of stdout')
    args = parser.parse_args()
    if not args.evidence_dir.is_dir():
        parser.error('evidence_dir must be an existing directory')
    if not re.fullmatch(r'[a-fA-F0-9]{7,40}', args.source_sha):
        parser.error('--source-sha must be 7–40 hexadecimal characters')
    expected_source = args.source_sha.lower()
    launch = provenance(args.evidence_dir, expected_source)
    if launch['matchesExpectedSourceSha'] is False:
        parser.error('launch.json source SHA does not match --source-sha')
    mapping_source = launch['launchSourceSha'].lower() if launch['matchesExpectedSourceSha'] else expected_source
    report = {
        'schemaVersion': 1,
        'scope': 'WebView2 renderer CPU/trace diagnostics, separate from the Win32 G3 gate',
        'provenance': launch,
        'limitations': [
            'g3:frame timings end at the second requestAnimationFrame callback, not a desktop-presented frame.',
            'DOM marks indicate that the fixture reached the observed DOM condition. The probe may observe that condition from a MutationObserver callback.',
            'Dialog wall time may include filename setup. IPC wall time includes waiting and transport; it is not Rust CPU time.',
            'Renderer trace durations are exclusive interval coverage, not profiled CPU time. Unobserved coverage is unknown, not idle.',
            'CDP CPU weights are sample intervals, separate from trace wall time. Interval weights use numeric clock containment only, not verified clock sync.',
            'CDP samples with backward time deltas are ordered by reconstructed sample timestamp before weighting.',
            'React weights require a matching source-mapped React package, explicit React URL, or named React frame. App and editor weights are leaf samples classified by their original file.',
            'React commit marks are timestamps after callbacks. Their spacing is not React execution time.',
            'Derived walls overlap their component intervals. Win32-to-renderer bounds assume a constant offset between overlapping calibration brackets.',
        ],
        'traceCategoryPriority': CATEGORIES,
        'cases': {str(size): {phase: summarize_phase(args.evidence_dir, size, phase, mapping_source)
                              for phase in ('open', 'edit')} for size in SIZES},
    }
    content = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    if args.out:
        args.out.write_text(content, encoding='utf-8', newline='\n')
    else:
        print(content, end='')


if __name__ == '__main__':
    main()
