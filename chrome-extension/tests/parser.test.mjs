import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  extractAssignmentsFromApiPayload,
  extractClassMapFromPayload,
  mergeAssignments,
  parseDueDateText,
  stripHtml,
} from '../src/shared/parser.js';
import {
  formatDueCountdown,
  generateICS,
  getUrgencyGroup,
} from '../src/shared/format.js';
import { getCourseColor } from '../src/shared/colors.js';
import { createDemoAssignments } from '../src/shared/demo-data.js';

const ROOT = path.resolve(import.meta.dirname, '..');

test('extractClassMapFromPayload extracts id-to-displayName map', () => {
  const payload = {
    value: [
      { id: 'cls-1', displayName: 'データベースシステム論' },
      { id: 'cls-2', displayName: 'Academic English III' },
    ],
  };
  const map = extractClassMapFromPayload(payload);
  assert.equal(map['cls-1'], 'データベースシステム論');
  assert.equal(map['cls-2'], 'Academic English III');
});

test('extractAssignmentsFromApiPayload parses Graph/OneNote JSON and excludes drafts', () => {
  const classMap = { 'cls-1': 'データベースシステム論' };
  const payload = {
    value: [
      {
        id: 'assign-101',
        classId: 'cls-1',
        displayName: '第8回レポート',
        dueDateTime: '2026-12-28T14:59:00Z',
        status: 'assigned',
        instructions: { content: '<p>PDFで提出してください。<br/>締切厳守 &amp; 記名必須</p>' },
        grading: { maxPoints: 100 },
        webUrl: 'https://teams.microsoft.com/l/entity/assign-101',
      },
      {
        id: 'assign-draft',
        classId: 'cls-1',
        displayName: '教員の下書き課題',
        dueDateTime: '2026-12-30T14:59:00Z',
        status: 'draft',
      },
      {
        id: 'assign-102',
        classId: 'cls-1',
        displayName: '第7回演習',
        dueDateTime: '2026-12-20T14:59:00Z',
        submissions: [{ status: 'submitted' }],
      },
    ],
  };

  const results = extractAssignmentsFromApiPayload(payload, classMap);
  assert.equal(results.length, 2);

  const first = results[0];
  assert.equal(first.externalId, 'assign-101');
  assert.equal(first.course, 'データベースシステム論');
  assert.equal(first.points, 100);
  assert.equal(first.completed, false);
  assert.match(first.instructions, /PDFで提出してください/);
  assert.match(first.instructions, /& 記名必須/);

  const second = results[1];
  assert.equal(second.externalId, 'assign-102');
  assert.equal(second.teamsStatus, 'submitted');
  assert.equal(second.completed, true);
});

test('parseDueDateText handles Japanese, English, and cross-year dates', () => {
  const ref = new Date(2026, 11, 25, 10, 0, 0); // 2026-12-25 10:00 local

  const today = new Date(parseDueDateText('期限: 今日 23:59', ref));
  assert.equal(today.getFullYear(), 2026);
  assert.equal(today.getMonth(), 11);
  assert.equal(today.getDate(), 25);
  assert.equal(today.getHours(), 23);
  assert.equal(today.getMinutes(), 59);

  const tomorrow = new Date(parseDueDateText('Due tomorrow at 5:30 PM', ref));
  assert.equal(tomorrow.getDate(), 26);
  assert.equal(tomorrow.getHours(), 17);
  assert.equal(tomorrow.getMinutes(), 30);

  const nextYear = new Date(parseDueDateText('1月10日 18:00', ref));
  assert.equal(nextYear.getFullYear(), 2027);
  assert.equal(nextYear.getMonth(), 0);
  assert.equal(nextYear.getDate(), 10);

  const enFull = new Date(parseDueDateText('Due Dec 28, 2026 11:59 PM', ref));
  assert.equal(enFull.getFullYear(), 2026);
  assert.equal(enFull.getMonth(), 11);
  assert.equal(enFull.getDate(), 28);
  assert.equal(enFull.getHours(), 23);
  assert.equal(enFull.getMinutes(), 59);
});

test('mergeAssignments deduplicates and preserves user notes/subtasks while syncing submission status', () => {
  const initial = mergeAssignments([], [
    {
      externalId: 'a-1',
      title: 'レポート課題',
      course: '応用数学 II',
      dueDate: '2026-12-28T14:59:00.000Z',
      teamsStatus: 'assigned',
      completed: false,
    },
  ]);

  assert.equal(initial.addedCount, 1);
  // ユーザーが独自にメモ・サブタスク・優先度を追加
  initial.tasks[0].notes = '先生に質問してから提出する';
  initial.tasks[0].priority = 'high';
  initial.tasks[0].subtasks = [{ id: 's1', text: '参考文献確認', done: true }];

  // 2回目の同期: Teams 側で提出済みに変化
  const synced = mergeAssignments(initial.tasks, [
    {
      externalId: 'a-1',
      title: 'レポート課題',
      course: '応用数学 II',
      dueDate: '2026-12-28T14:59:00.000Z',
      teamsStatus: 'submitted',
      completed: true,
    },
    {
      // externalId がない DOM スキャンからの重複課題
      externalId: null,
      title: 'レポート課題',
      course: '応用数学 II',
      dueDate: '2026-12-28T14:59:00.000Z',
      teamsStatus: 'submitted',
      completed: true,
    },
  ]);

  assert.equal(synced.tasks.length, 1);
  assert.equal(synced.addedCount, 0);
  assert.equal(synced.tasks[0].completed, true);
  assert.equal(synced.tasks[0].teamsStatus, 'submitted');
  assert.equal(synced.tasks[0].notes, '先生に質問してから提出する');
  assert.equal(synced.tasks[0].priority, 'high');
  assert.equal(synced.tasks[0].subtasks.length, 1);
});

test('format helpers, urgency grouping, course colors, and ICS export work properly', () => {
  const now = new Date('2026-12-25T10:00:00Z');
  const demo = createDemoAssignments(now);
  const { tasks } = mergeAssignments([], demo, now.toISOString());

  assert.equal(tasks.length, 8);
  assert.equal(getUrgencyGroup(tasks[1], now), 'overdue');

  const overdueCd = formatDueCountdown(tasks[1].dueDate, now);
  assert.equal(overdueCd.tone, 'danger');
  assert.match(overdueCd.label, /超過/);

  // 同じ教科名なら同じ色になる
  assert.deepEqual(getCourseColor('応用数学 II'), getCourseColor('応用数学 II'));

  // ICS 生成（未完了の期限あり課題のみ VEVENT 出力）
  const ics = generateICS(tasks);
  assert.match(ics, /^BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /データベースシステム論/);
  assert.match(ics, /END:VCALENDAR$/);

  assert.equal(stripHtml('<b>Hello</b><br>World'), 'Hello\nWorld');
});

test('manifest.json is valid MV3 and all referenced files exist', () => {
  const manifestPath = path.join(ROOT, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  assert.equal(manifest.manifest_version, 3);
  assert.ok(fs.existsSync(path.join(ROOT, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(ROOT, manifest.action.default_popup)));

  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(ROOT, iconPath)), `Missing icon: ${iconPath}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const jsPath of cs.js) {
      assert.ok(fs.existsSync(path.join(ROOT, jsPath)), `Missing content script: ${jsPath}`);
    }
  }
});
