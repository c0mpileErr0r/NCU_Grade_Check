const splitDepartmentNames = new Map([
  ['CE', '土木工程學系'],
  ['MATH', '數學系'],
  ['ME', '機械工程學系'],
  ['BA', '企業管理學系'],
  ['CSIE', '資訊工程學系'],
  ['EE', '電機工程學系'],
]);

export function requiresClassSection(departmentId = '') {
  return splitDepartmentNames.has(departmentId)
    || [...splitDepartmentNames.keys()].some((baseId) => departmentId.startsWith(`${baseId}_`));
}

export function standardizeDepartmentSuffix(value = '') {
  const name = String(value).replace(/\s+/g, '').trim();
  const group = name.match(/^(.*?)([（(].*[）)])$/);
  const base = group ? group[1] : name;
  const qualifier = group ? group[2] : '';
  const standardized = base.endsWith('系') && !base.endsWith('學系')
    ? `${base.slice(0, -1)}學系`
    : base;
  return `${standardized}${qualifier}`;
}

export function cleanDepartmentName(value = '') {
  const cleaned = String(value)
    .replace(/\[[^\]]*\]|【[^】]*】/g, '')
    .replace(/[（(]\s*含[^）)]*[）)]/g, '')
    .replace(/[A-Za-z0-9_\-]+/g, '')
    .replace(/\s+/g, '')
    .trim();
  return standardizeDepartmentSuffix(cleaned);
}

export function buildDepartmentOptions(index = [], entryYear = '') {
  const sourceEntries = index.filter((entry) => entry.programType === 'department'
    && (!entryYear || Number(entry.entryYear) === Number(entryYear)));
  const departments = new Map();

  for (const entry of sourceEntries) {
    const matchedSplit = [...splitDepartmentNames.keys()].find((id) => entry.departmentId === id || entry.departmentId.startsWith(`${id}_`));
    const id = matchedSplit ?? entry.departmentId;
    if (!departments.has(id)) {
      departments.set(id, {
        id,
        name: splitDepartmentNames.get(id) ?? (cleanDepartmentName(entry.departmentName) || id),
        split: splitDepartmentNames.has(id),
      });
    }
  }

  return [...departments.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'))
    .flatMap((department) => department.split
      ? ['A', 'B'].map((classSection) => ({
        ...department,
        classSection,
        value: `${department.id}::${classSection}`,
        label: `${department.name}-${classSection}班`,
      }))
      : [{ ...department, value: department.id, label: department.name }]);
}

export function parseDepartmentSelection(value = '') {
  const match = String(value).match(/^(.+)::([AB])$/);
  return match ? { departmentId: match[1], classSection: match[2] } : { departmentId: String(value), classSection: '' };
}

export function hasIndexedDepartment(index = [], entryYear, departmentId) {
  if (index.some((entry) => Number(entry.entryYear) === Number(entryYear)
    && entry.programType === 'department' && entry.departmentId === departmentId)) return true;
  return [...splitDepartmentNames.keys()].some((baseId) => departmentId === baseId
    && index.some((entry) => Number(entry.entryYear) === Number(entryYear)
      && entry.programType === 'department' && entry.departmentId.startsWith(`${baseId}_`)));
}
