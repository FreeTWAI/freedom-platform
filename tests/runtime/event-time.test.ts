import {test} from 'node:test';
import assert from 'node:assert/strict';
import {formatIsoLocal} from '../../apps/portal-web/src/format.js';
import {formatEventTime} from '../../packages/shared/event-time.js';

test('server renders labelled Taiwan time across midnight',()=>{
  assert.equal(formatEventTime('2026-12-28T15:59Z','2026-12-28T16:00Z'),'台灣時間 2026/12/28 23:59 – 2026/12/29 00:00');
});
test('equal wall times need no duplicate, including another UTC+8 zone',()=>{
  for(const zone of ['Asia/Taipei','Asia/Singapore']){
    assert.equal(formatEventTime('2026-12-29T03:10Z','2026-12-29T04:10Z',zone),'台灣時間 2026/12/29 11:10–12:10');
  }
});
test('different viewer times appear on either the same or previous date',()=>{
  const instant='2026-12-29T03:10Z';
  assert.equal(formatEventTime(instant,undefined,'Asia/Tokyo'),'台灣時間 2026/12/29 11:10（你的時間：2026/12/29 12:10）');
  assert.equal(formatEventTime(instant,undefined,'America/New_York'),'台灣時間 2026/12/29 11:10（你的時間：2026/12/28 22:10）');
});
test('a viewer range follows the DST change at the event instant',()=>{
  assert.equal(formatEventTime('2026-03-08T06:30Z','2026-03-08T07:30Z','America/New_York'),'台灣時間 2026/03/08 14:30–15:30（你的時間：2026/03/08 01:30–03:30）');
});
test('a missing or malformed time shows a placeholder instead of throwing',()=>{
  for(const starts of [undefined,'','not-a-date'])assert.equal(formatEventTime(starts as unknown as string,'2026-12-29T04:10Z','Asia/Taipei'),'時間未定');
  assert.equal(formatEventTime('2026-12-29T03:10Z','not-a-date','Asia/Taipei'),'台灣時間 2026/12/29 11:10');
});

test('feed timestamps follow the current process zone for creation and edit times', () => {
  const previous = process.env.TZ;
  try {
    for (const zone of ['Asia/Taipei', 'America/New_York', 'Asia/Taipei']) {
      process.env.TZ = zone;
      const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const expected = new Intl.DateTimeFormat('zh-TW', {
        year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      });
      for (const iso of ['2026-03-08T06:30Z', '2026-03-08T07:30Z']) {
        assert.equal(formatIsoLocal(iso, resolved), expected.format(new Date(iso)));
        assert.equal(formatIsoLocal(iso), expected.format(new Date(iso)));
      }
      assert.equal(formatIsoLocal('malformed', resolved), 'malformed');
      assert.equal(formatIsoLocal(null, resolved), '—');
    }
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
