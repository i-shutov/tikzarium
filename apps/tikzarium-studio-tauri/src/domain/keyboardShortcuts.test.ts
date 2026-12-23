import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesPhysicalKey, resolvePhysicalLetter } from './keyboardShortcuts.ts';

test('matchesPhysicalKey matches both English QWERTY and Russian ЙЦУКЕН layouts via ev.code', () => {
  const cases: Array<[string, string, string, string]> = [
    ['KeyK', 'k', 'л', 'k'],
    ['KeyS', 's', 'ы', 's'],
    ['KeyZ', 'z', 'я', 'z'],
    ['KeyY', 'y', 'н', 'y'],
    ['KeyF', 'f', 'а', 'f'],
    ['KeyG', 'g', 'п', 'g'],
    ['KeyH', 'h', 'р', 'h'],
    ['KeyO', 'o', 'щ', 'o'],
    ['KeyN', 'n', 'т', 'n'],
    ['KeyD', 'd', 'в', 'd'],
    ['KeyC', 'c', 'с', 'c'],
    ['KeyT', 't', 'е', 't'],
    ['KeyM', 'm', 'ь', 'm'],
    ['KeyP', 'p', 'з', 'p'],
    ['Slash', '/', '.', '/'],
    ['BracketRight', ']', 'ъ', ']'],
  ];

  for (const [code, enKey, ruKey, fallback] of cases) {
    assert.equal(matchesPhysicalKey({ code, key: enKey }, code, fallback), true, `EN ${code}`);
    assert.equal(matchesPhysicalKey({ code, key: ruKey }, code, fallback), true, `RU ${code}`);
    assert.equal(matchesPhysicalKey({ code: 'KeyQ', key: ruKey }, code, fallback), false, `wrong code ${code}`);
    assert.equal(matchesPhysicalKey({ code: '', key: fallback }, code, fallback), true, `fallback ${fallback}`);
    assert.equal(matchesPhysicalKey({ code: undefined, key: fallback.toUpperCase() }, code, fallback), true, `undefined code ${fallback}`);
  }
});

test('resolvePhysicalLetter resolves Russian tool keys to physical ASCII tool letters', () => {
  const pairs: Array<[string, string, string]> = [
    ['KeyV', 'м', 'V'],
    ['KeyB', 'и', 'B'],
    ['KeyM', 'ь', 'M'],
    ['KeyD', 'в', 'D'],
    ['KeyP', 'з', 'P'],
    ['KeyG', 'п', 'G'],
    ['KeyI', 'ш', 'I'],
    ['KeyL', 'д', 'L'],
    ['KeyA', 'ф', 'A'],
    ['KeyR', 'к', 'R'],
    ['KeyC', 'с', 'C'],
    ['KeyN', 'т', 'N'],
  ];
  for (const [code, ruKey, expected] of pairs) {
    assert.equal(resolvePhysicalLetter({ code, key: ruKey }), expected);
  }
  assert.equal(resolvePhysicalLetter({ code: 'Digit1', key: '1' }), '');
  assert.equal(resolvePhysicalLetter({ code: '', key: 'v' }), 'V');
});
