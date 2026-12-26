import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BPMN_F1_CATALOG,
  BPMN_PRESETS,
  MAX_BPMN_XML_BYTES,
  buildBpmnPreviewSvg,
  canRedoBpmnHistory,
  canUndoBpmnHistory,
  createBpmnHistory,
  deleteBpmnElementFromXml,
  insertBpmnFlowInXml,
  insertBpmnNodeInXml,
  moveBpmnShapeBoundsInXml,
  parseBpmnDocument,
  pushBpmnHistory,
  redoBpmnHistory,
  renameBpmnElementInXml,
  undoBpmnHistory,
  updateBpmnSequenceFlowConditionInXml,
  validateBpmnSemantics,
} from './bpmnStudio';
import { computeSourceDigest } from './sourceDigest';
import { applyCheckedSourcePatch } from './sourcePatchEngine';

describe('ST-BPMN / Phase F3 — bpmnStudio', () => {
  it('validates presets 1–4 with zero errors and accurate structural counts', () => {
    assert.equal(BPMN_PRESETS.length, 5);
    for (let i = 0; i < 4; i++) {
      const preset = BPMN_PRESETS[i];
      const report = validateBpmnSemantics(preset.xml);
      const errors = report.diagnostics.filter((d) => d.severity === 'error');
      assert.equal(report.ok, true, `preset ${preset.id} should be valid`);
      assert.deepEqual(errors, [], `unexpected errors in ${preset.id}`);
    }

    const order = parseBpmnDocument(BPMN_PRESETS[0].xml);
    assert.equal(order.nodes.length, 8);
    assert.equal(order.flows.length, 8);
    assert.equal(order.flows.find((f) => f.id === 'Flow_Yes')?.condition, 'approved == true');

    const b2b = parseBpmnDocument(BPMN_PRESETS[1].xml);
    assert.equal(b2b.participants.length, 2);
    assert.equal(b2b.flows.filter((f) => f.isMessage).length, 2);

    const sub = parseBpmnDocument(BPMN_PRESETS[2].xml);
    assert.ok(sub.nodes.some((n) => n.tag === 'subProcess'));
    assert.ok(sub.nodes.some((n) => n.tag === 'boundaryEvent' && n.hasTimerEventDefinition));

    const ext = parseBpmnDocument(BPMN_PRESETS[3].xml);
    assert.equal(ext.lanes.length, 2);
    assert.equal(ext.extensionElementsCount, 2);
    assert.ok(BPMN_PRESETS[3].xml.includes('\r\n'));
  });

  it('preset 5 intentionally emits BPMN-SEQ-CROSS-POOL, BPMN-MSG-SAME-POOL, and BPMN-START-INCOMING', () => {
    const preset5 = BPMN_PRESETS[4];
    const report = validateBpmnSemantics(preset5.xml);
    assert.equal(report.ok, false);
    const codes = new Set(report.diagnostics.map((d) => d.code));
    assert.ok(codes.has('BPMN-SEQ-CROSS-POOL'));
    assert.ok(codes.has('BPMN-MSG-SAME-POOL'));
    assert.ok(codes.has('BPMN-START-INCOMING'));
  });

  it('rejects XXE <!DOCTYPE and <!ENTITY case-insensitively with BPMN-XXE-DOCTYPE', () => {
    const payload1 = '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><bpmn:definitions/>';
    const r1 = validateBpmnSemantics(payload1);
    assert.equal(r1.ok, false);
    assert.equal(r1.hasXxe, true);
    assert.equal(r1.diagnostics[0]?.code, 'BPMN-XXE-DOCTYPE');

    const payload2 = '<?xml version="1.0"?>\n<!doctype svg><bpmn:definitions/>';
    const r2 = validateBpmnSemantics(payload2);
    assert.equal(r2.ok, false);
    assert.equal(r2.hasXxe, true);
    assert.equal(r2.diagnostics[0]?.line, 2);
    assert.equal(r2.diagnostics[0]?.code, 'BPMN-XXE-DOCTYPE');

    const patched = renameBpmnElementInXml(payload1, 'any', 'nope');
    assert.equal(patched.ok, false);
    assert.equal(patched.nextXml, payload1);
  });

  it('rejects payloads exceeding 4 MiB with BPMN-SIZE-LIMIT', () => {
    const oversized = '<bpmn:definitions>' + 'x'.repeat(MAX_BPMN_XML_BYTES + 16) + '</bpmn:definitions>';
    const report = validateBpmnSemantics(oversized);
    assert.equal(report.ok, false);
    assert.equal(report.diagnostics[0]?.code, 'BPMN-SIZE-LIMIT');
  });

  it('emits BPMN-DUPLICATE-ID for duplicate @id values', () => {
    const xml = `<bpmn:definitions>
      <bpmn:process id="P1">
        <bpmn:startEvent id="Dup"/>
        <bpmn:endEvent id="Dup"/>
      </bpmn:process>
    </bpmn:definitions>`;
    const report = validateBpmnSemantics(xml);
    assert.equal(report.ok, false);
    assert.ok(report.diagnostics.some((d) => d.code === 'BPMN-DUPLICATE-ID' && d.elementId === 'Dup'));
  });

  it('emits BPMN-REF-BROKEN for broken flow target and broken participant processRef', () => {
    const xml = `<bpmn:definitions>
      <bpmn:collaboration id="C1">
        <bpmn:participant id="Pool_Ghost" processRef="NoSuchProc"/>
      </bpmn:collaboration>
      <bpmn:process id="P1">
        <bpmn:startEvent id="S1"/>
        <bpmn:sequenceFlow id="F_Bad" sourceRef="S1" targetRef="MissingNode"/>
      </bpmn:process>
    </bpmn:definitions>`;
    const report = validateBpmnSemantics(xml);
    assert.equal(report.ok, false);
    const brokenIds = report.diagnostics
      .filter((d) => d.code === 'BPMN-REF-BROKEN')
      .map((d) => d.elementId);
    assert.ok(brokenIds.includes('Pool_Ghost'));
    assert.ok(brokenIds.includes('F_Bad'));
  });

  it('emits BPMN-END-OUTGOING for outgoing sequenceFlow from endEvent', () => {
    const xml = `<bpmn:definitions>
      <bpmn:process id="P1">
        <bpmn:startEvent id="S1"/>
        <bpmn:endEvent id="E1"/>
        <bpmn:userTask id="T1"/>
        <bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="E1"/>
        <bpmn:sequenceFlow id="F2" sourceRef="E1" targetRef="T1"/>
      </bpmn:process>
    </bpmn:definitions>`;
    const report = validateBpmnSemantics(xml);
    assert.equal(report.ok, false);
    assert.ok(report.diagnostics.some((d) => d.code === 'BPMN-END-OUTGOING' && d.elementId === 'E1'));
  });

  it('emits BPMN-ISOLATED-NODE and BPMN-MISSING-DI warnings', () => {
    const xml = `<bpmn:definitions>
      <bpmn:process id="P1">
        <bpmn:userTask id="Lonely" name="Alone"/>
      </bpmn:process>
    </bpmn:definitions>`;
    const report = validateBpmnSemantics(xml);
    assert.equal(report.ok, true);
    const codes = report.diagnostics.map((d) => d.code);
    assert.ok(codes.includes('BPMN-ISOLATED-NODE'));
    assert.ok(codes.includes('BPMN-MISSING-DI'));
  });

  it('returns byte-identical XML for no-op edits', () => {
    const xml = BPMN_PRESETS[0].xml;
    const m = moveBpmnShapeBoundsInXml(xml, 'Task_Review', 130, 118, 128, 64);
    assert.equal(m.ok, true);
    assert.equal(m.nextXml, xml);

    const r = renameBpmnElementInXml(xml, 'Task_Review', 'Проверить заказ');
    assert.equal(r.ok, true);
    assert.equal(r.nextXml, xml);

    const c = updateBpmnSequenceFlowConditionInXml(xml, 'Flow_Yes', 'approved == true');
    assert.equal(c.ok, true);
    assert.equal(c.nextXml, xml);
  });

  it('moveBpmnShapeBoundsInXml updates dc:Bounds and inversePatch restores exact SHA-256', () => {
    const xml = BPMN_PRESETS[3].xml;
    const origSha = computeSourceDigest(xml);
    const res = moveBpmnShapeBoundsInXml(xml, 'Task_Camunda', 240, 60, 150, 70);
    assert.equal(res.ok, true);
    assert.ok(res.inversePatch);
    assert.notEqual(res.nextXml, xml);

    const moved = parseBpmnDocument(res.nextXml);
    assert.deepEqual(moved.shapeByElement['Task_Camunda']?.bounds, {
      x: 240,
      y: 60,
      width: 150,
      height: 70,
    });
    assert.ok(res.nextXml.includes('<!-- НЕ УДАЛЯТЬ: комментарий и CRLF обязаны сохраниться побайтово -->'));
    assert.ok(res.nextXml.includes('<camunda:formField id="budget" label="Бюджет" type="long" />'));
    assert.ok(res.nextXml.includes('\r\n'));

    const undone = applyCheckedSourcePatch(res.nextXml, res.inversePatch!);
    assert.equal(undone.ok, true);
    assert.equal(computeSourceDigest(undone.nextSource), origSha);
  });

  it('renameBpmnElementInXml preserves comments, camunda:*/zeebe:*, unknown attrs, and CRLF', () => {
    const xml = BPMN_PRESETS[3].xml;
    const origSha = computeSourceDigest(xml);
    const res = renameBpmnElementInXml(xml, 'Task_Camunda', 'Новое & "Согласование"');
    assert.equal(res.ok, true);
    assert.ok(res.inversePatch);

    assert.ok(res.nextXml.includes('name="Новое &amp; &quot;Согласование&quot;"'));
    assert.ok(res.nextXml.includes('data-custom="keep-me"'));
    assert.ok(res.nextXml.includes('<zeebe:taskDefinition type="billing-sync" retries="3" />'));
    assert.ok(res.nextXml.includes('<camunda:formField id="budget" label="Бюджет" type="long" />'));
    assert.ok(res.nextXml.includes('<!-- НЕ УДАЛЯТЬ: комментарий и CRLF обязаны сохраниться побайтово -->'));
    // Every single line break remains CRLF
    assert.equal(res.nextXml.replace(/\r\n/g, '').includes('\n'), false);

    const parsed = parseBpmnDocument(res.nextXml);
    assert.equal(parsed.nodes.find((n) => n.id === 'Task_Camunda')?.name, 'Новое & "Согласование"');

    const undone = applyCheckedSourcePatch(res.nextXml, res.inversePatch!);
    assert.equal(undone.ok, true);
    assert.equal(computeSourceDigest(undone.nextSource), origSha);

    // Also test inserting @name when missing
    const noName = '<bpmn:definitions><bpmn:process id="P1"><bpmn:startEvent id="S1" /></bpmn:process></bpmn:definitions>';
    const inserted = renameBpmnElementInXml(noName, 'S1', 'Старт');
    assert.equal(inserted.ok, true);
    assert.equal(parseBpmnDocument(inserted.nextXml).nodes[0]?.name, 'Старт');
  });

  it('updateBpmnSequenceFlowConditionInXml adds, updates, and clears conditionExpression', () => {
    const xml = BPMN_PRESETS[0].xml;
    const origSha = computeSourceDigest(xml);

    // Add condition to self-closing sequenceFlow
    const added = updateBpmnSequenceFlowConditionInXml(xml, 'Flow_1', 'amount > 0 && valid');
    assert.equal(added.ok, true);
    assert.equal(
      parseBpmnDocument(added.nextXml).flows.find((f) => f.id === 'Flow_1')?.condition,
      'amount > 0 && valid'
    );
    const undoAdd = applyCheckedSourcePatch(added.nextXml, added.inversePatch!);
    assert.equal(computeSourceDigest(undoAdd.nextSource), origSha);

    // Update existing condition
    const updated = updateBpmnSequenceFlowConditionInXml(xml, 'Flow_Yes', 'score >= 80');
    assert.equal(updated.ok, true);
    assert.equal(
      parseBpmnDocument(updated.nextXml).flows.find((f) => f.id === 'Flow_Yes')?.condition,
      'score >= 80'
    );

    // Clear existing condition
    const cleared = updateBpmnSequenceFlowConditionInXml(updated.nextXml, 'Flow_Yes', '');
    assert.equal(cleared.ok, true);
    assert.equal(
      parseBpmnDocument(cleared.nextXml).flows.find((f) => f.id === 'Flow_Yes')?.condition,
      null
    );
  });

  it('insertBpmnNodeInXml and insertBpmnFlowInXml insert valid BPMN + BPMNDI entries', () => {
    const xml = BPMN_PRESETS[1].xml;
    const nRes = insertBpmnNodeInXml(xml, {
      processId: 'Proc_Buyer',
      tag: 'serviceTask',
      id: 'Task_Archive',
      name: 'Архивация',
      x: 470,
      y: 65,
    });
    assert.equal(nRes.ok, true);
    const afterNode = parseBpmnDocument(nRes.nextXml);
    assert.ok(afterNode.nodes.some((n) => n.id === 'Task_Archive'));
    assert.ok(afterNode.shapeByElement['Task_Archive']);

    // Reject duplicate id
    const dupRes = insertBpmnNodeInXml(nRes.nextXml, {
      processId: 'Proc_Buyer',
      tag: 'userTask',
      id: 'Task_Archive',
      name: 'Дубль',
      x: 10,
      y: 10,
    });
    assert.equal(dupRes.ok, false);

    // Insert sequenceFlow
    const sfRes = insertBpmnFlowInXml(nRes.nextXml, {
      isMessage: false,
      id: 'F_Arch',
      sourceRef: 'Catch_Invoice',
      targetRef: 'Task_Archive',
    });
    assert.equal(sfRes.ok, true);
    const afterSf = parseBpmnDocument(sfRes.nextXml);
    assert.ok(afterSf.flows.some((f) => f.id === 'F_Arch' && !f.isMessage));
    assert.ok(afterSf.edges.some((e) => e.bpmnElement === 'F_Arch'));

    // Insert messageFlow into collaboration
    const mfRes = insertBpmnFlowInXml(sfRes.nextXml, {
      isMessage: true,
      id: 'Msg_Ack',
      sourceRef: 'Task_Archive',
      targetRef: 'Pool_Supplier',
      name: 'ACK',
    });
    assert.equal(mfRes.ok, true);
    const afterMf = parseBpmnDocument(mfRes.nextXml);
    assert.ok(afterMf.flows.some((f) => f.id === 'Msg_Ack' && f.isMessage));
    assert.equal(
      afterMf.diagnostics.filter((d) => d.severity === 'error').length,
      0
    );
  });

  it('deleteBpmnElementFromXml removes node, referencing flows, lane refs, shapes, and edges cleanly', () => {
    const xml = BPMN_PRESETS[3].xml;
    const origSha = computeSourceDigest(xml);
    const delRes = deleteBpmnElementFromXml(xml, 'Task_Camunda');
    assert.equal(delRes.ok, true);
    assert.ok(delRes.inversePatch);

    const parsed = parseBpmnDocument(delRes.nextXml);
    assert.ok(!parsed.nodes.some((n) => n.id === 'Task_Camunda'));
    assert.ok(!parsed.flows.some((f) => f.id === 'FX_1' || f.id === 'FX_2'));
    assert.ok(!parsed.shapeByElement['Task_Camunda']);
    assert.ok(!parsed.lanes.some((l) => l.flowNodeRefs.includes('Task_Camunda')));
    // Other extensionElements remain intact!
    assert.equal(parsed.extensionElementsCount, 1);
    assert.ok(delRes.nextXml.includes('<zeebe:taskDefinition type="billing-sync" retries="3" />'));

    const undone = applyCheckedSourcePatch(delRes.nextXml, delRes.inversePatch!);
    assert.equal(undone.ok, true);
    assert.equal(computeSourceDigest(undone.nextSource), origSha);
  });

  it('BpmnHistoryStack supports create, push, undo, redo, dedupe, and branch truncation', () => {
    let h = createBpmnHistory('v0', 'init');
    assert.equal(canUndoBpmnHistory(h), false);
    assert.equal(canRedoBpmnHistory(h), false);

    // Pushing identical xml is a no-op
    const same = pushBpmnHistory(h, 'v0', 'dup');
    assert.equal(same, h);

    h = pushBpmnHistory(h, 'v1', 'step 1');
    h = pushBpmnHistory(h, 'v2', 'step 2');
    assert.equal(canUndoBpmnHistory(h), true);
    assert.equal(canRedoBpmnHistory(h), false);

    const u1 = undoBpmnHistory(h);
    assert.ok(u1);
    assert.equal(u1.entry.xml, 'v1');
    h = u1.stack;
    assert.equal(canRedoBpmnHistory(h), true);

    const r1 = redoBpmnHistory(h);
    assert.ok(r1);
    assert.equal(r1.entry.xml, 'v2');
    h = r1.stack;

    const u2 = undoBpmnHistory(h)!;
    h = pushBpmnHistory(u2.stack, 'v2-alt', 'branch');
    assert.equal(canRedoBpmnHistory(h), false);
    assert.equal(h.entries[h.index].xml, 'v2-alt');
  });

  it('BPMN_F1_CATALOG has 12 Russian cards and buildBpmnPreviewSvg escapes XML safely', () => {
    assert.equal(BPMN_F1_CATALOG.length, 12);
    for (const card of BPMN_F1_CATALOG) {
      assert.ok(card.id && card.titleRu && card.summaryRu && card.rulesRu && card.snippet);
    }

    const xssLike = `<bpmn:definitions>
      <bpmn:process id="P1">
        <bpmn:subProcess id="Sub1" name="A &lt;script&gt;alert(1)&lt;/script&gt; &amp; B"/>
      </bpmn:process>
    </bpmn:definitions>`;
    const svg = buildBpmnPreviewSvg(parseBpmnDocument(xssLike));
    assert.ok(svg.startsWith('<svg '));
    assert.ok(!svg.includes('<script>'));
    assert.ok(svg.includes('&lt;script&gt;alert(1)&lt;/script&gt; &amp; B'));
    assert.ok(svg.includes('>+<')); // subProcess [+] marker
  });

  it('rejects trailing unclosed tags and malformed XML structures with BPMN-XML-MALFORMED', () => {
    const base = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D1">
  <bpmn:process id="P1"><bpmn:startEvent id="S1"/></bpmn:process>
</bpmn:definitions>`;
    assert.equal(validateBpmnSemantics(base).ok, true);

    for (const bad of [
      `${base}\n<broken`,
      `${base}\n<bpmn:task id="T9"/>`,
      `${base}\ngarbage`,
      `${base}\n<!-- unclosed`,
      `${base}\n<![CDATA[junk]]>`,
      `<bpmn:definitions><bpmn:process id="P1"></bpmn:definitions>`,
      ``,
    ]) {
      const report = validateBpmnSemantics(bad);
      assert.equal(report.ok, false, `Expected invalid XML for: ${JSON.stringify(bad)}`);
      assert.ok(
        report.diagnostics.some((d) => d.code === 'BPMN-XML-MALFORMED'),
        `Expected BPMN-XML-MALFORMED for: ${JSON.stringify(bad)}`
      );
    }
  });
});
