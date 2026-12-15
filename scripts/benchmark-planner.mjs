import { readFile } from 'node:fs/promises';
import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { generateSchedules } from '../js/planner.js';
import { requiredCoursesForTerm } from '../js/rule-service.js';

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const data = await readJson('../data/1152/offerings.json');
const rule = await readJson('../Major/114/BA_114.json');
if (data.offerings.length !== 843 || data.retrievedAt !== '2026-12-07') {
  throw new Error(`Expected the verified 843-offering snapshot dated 2026-12-07; found ${data.offerings.length} dated ${data.retrievedAt}.`);
}

const required = requiredCoursesForTerm(rule, 114, '1152');
const args = {
  offerings: data.offerings,
  creditLimit: 18,
  avoidSlots: ['1:1'],
  requiredCourseCodes: required.map((item) => item.courseCode),
  departmentRequiredCourseCodes: required.filter((item) => item.category === '系必修').map((item) => item.courseCode),
  termRequiredCourseDetails: required,
  distributionContext: { classSection: 'A' },
  maxResults: 5,
};

generateSchedules(args); // Warm-up before measuring.
const durationsMs = [];
let result;
for (let i = 0; i < 5; i += 1) {
  const start = performance.now();
  result = generateSchedules(args);
  durationsMs.push(performance.now() - start);
}
const sorted = [...durationsMs].sort((a, b) => a - b);

console.log(JSON.stringify({
  dataset: { semester: data.semester, offerings: data.offerings.length, retrievedAt: data.retrievedAt },
  scenario: { admissionYear: 114, department: 'BA', classSection: 'A', planningTerm: '1152', creditLimit: 18, avoidSlots: args.avoidSlots, requiredCourses: args.requiredCourseCodes },
  environment: { runtime: process.version, os: `${os.type()} ${os.release()}`, cpu: os.cpus()[0]?.model ?? 'unknown' },
  result: { plans: result.plans.length, visited: result.visited, maxResults: args.maxResults },
  measuredMs: durationsMs.map((value) => Number(value.toFixed(2))),
  medianMs: Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)),
}, null, 2));
