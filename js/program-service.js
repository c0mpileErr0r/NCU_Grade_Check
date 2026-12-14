const programSources = {
  minor: { file: './Minor/minors.json', items: 'minors', name: (item) => item.name },
  micro: { file: './Micro_Program/programs.json', items: 'programs', name: (item) => item.name },
  expertise: { file: './Fields_of_Specialty/fields.json', items: 'fields', name: (item) => item.nameZh },
  credit: { file: './Credit_Program/programs.json', items: 'programs', name: (item) => item.name },
};

export async function loadProgramOptions() {
  const entries = await Promise.all(Object.entries(programSources).map(async ([type, source]) => {
    const response = await fetch(source.file, { cache: 'no-store' });
    if (!response.ok) throw new Error(`無法載入${type}清單 (${response.status})`);
    const data = await response.json();
    const names = (data[source.items] ?? []).map(source.name).filter((name) => typeof name === 'string' && name.trim());
    return [type, [...new Set(names)]];
  }));
  return Object.fromEntries(entries);
}
