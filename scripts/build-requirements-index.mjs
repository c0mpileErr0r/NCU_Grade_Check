import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

export async function rebuildRequirementsIndex() {
  const rulesRoot = join(root, 'Major');
  const ruleIndex = [];
  for (const year of await readdir(rulesRoot, { withFileTypes: true })) {
    if (!year.isDirectory() || !/^\d{3}$/.test(year.name)) continue;
    for (const file of await readdir(join(rulesRoot, year.name))) {
      if (!file.endsWith('.json')) continue;
      try {
        const rule = JSON.parse(await readFile(join(rulesRoot, year.name, file), 'utf8'));
        const departmentId = rule.program?.departmentId ?? rule.program?.departmentCode ?? rule.abbreviation ?? file.split('_')[0];
        const departmentName = rule.program?.department ?? rule.unitName ?? rule.program?.title ?? rule.departmentName ?? file;
        const inferredType = /_SP$/i.test(departmentId) || /專長/.test(departmentName) ? 'specialization'
          : /_EQ$/i.test(departmentId) || /等同課程|課程地圖/.test(departmentName) ? 'reference'
            : 'department';
        ruleIndex.push({
          entryYear: Number(year.name), departmentId, departmentName,
          programType: rule.program?.programType ?? inferredType,
          file: `Major/${year.name}/${file}`,
        });
      } catch { /* Invalid JSON is omitted so the UI can report the missing rule. */ }
    }
  }
  ruleIndex.sort((a, b) => a.entryYear - b.entryYear || a.departmentId.localeCompare(b.departmentId, 'en'));
  await writeFile(join(root, 'data', 'requirements-index.json'), JSON.stringify(ruleIndex, null, 2) + '\n', 'utf8');
  const departmentIndexRoot = join(root, 'data', 'major-departments');
  await mkdir(departmentIndexRoot, { recursive: true });
  for (const entryYear of new Set(ruleIndex.map((entry) => entry.entryYear))) {
    const departments = ruleIndex.filter((entry) => entry.entryYear === entryYear && entry.programType === 'department');
    await writeFile(join(departmentIndexRoot, `${entryYear}.json`), JSON.stringify(departments, null, 2) + '\n', 'utf8');
  }
  return ruleIndex;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = await rebuildRequirementsIndex();
  console.log(JSON.stringify({ source: 'Major', entries: index.length, years: [...new Set(index.map((item) => item.entryYear))] }));
}
