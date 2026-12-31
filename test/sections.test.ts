import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isForOtherSection } from '../src/sections.ts';

test('recognises the ways teachers name a section in a title', () => {
  const forSectionD = ['Sec D : Task 15', 'Section D Quiz', 'Submission Portal- @CS D', 'Report Submission: CS-D', 'BCS-5D Lab', 'SECTION D'];
  for (const title of forSectionD) {
    assert.equal(isForOtherSection(title, 'C'), true, title);
    assert.equal(isForOtherSection(title, 'd'), false, title);
  }
});

test('a title for several sections counts for each of them', () => {
  for (const title of ['Sections A, B & C: Quiz 3', 'Sec B and C - Lab', 'CS-B/C Assignment']) {
    assert.equal(isForOtherSection(title, 'C'), false, title);
    assert.equal(isForOtherSection(title, 'G'), true, title);
  }
});

test('titles that name no section are never hidden', () => {
  const titles = ['Assignment # 1', 'CS2009 Project', 'Part B questions', 'Section 2 reading', 'read section a', 'Quiz A', 'CS Lab 4', 'AI Assignment', 'DAA Semester Project'];
  for (const title of titles) assert.equal(isForOtherSection(title, 'C'), false, title);
});
