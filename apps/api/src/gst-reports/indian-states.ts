/**
 * GST state / union territory codes (first two digits of a GSTIN) and the names marketplaces use for them.
 * Marketplace reports spell some states differently ("Jammu & Kashmir", "Keralam", "Orissa"), so names are
 * normalised before grouping; otherwise one state would be split across several rows.
 */
const STATES: { code: string; name: string; aliases?: string[] }[] = [
  { code: '01', name: 'Jammu and Kashmir', aliases: ['Jammu & Kashmir', 'J&K'] },
  { code: '02', name: 'Himachal Pradesh' },
  { code: '03', name: 'Punjab' },
  { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand', aliases: ['Uttaranchal'] },
  { code: '06', name: 'Haryana' },
  { code: '07', name: 'Delhi', aliases: ['New Delhi', 'NCT of Delhi', 'National Capital Territory of Delhi'] },
  { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '10', name: 'Bihar' },
  { code: '11', name: 'Sikkim' },
  { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' },
  { code: '14', name: 'Manipur' },
  { code: '15', name: 'Mizoram' },
  { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' },
  { code: '18', name: 'Assam' },
  { code: '19', name: 'West Bengal' },
  { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha', aliases: ['Orissa'] },
  { code: '22', name: 'Chhattisgarh', aliases: ['Chattisgarh'] },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '24', name: 'Gujarat' },
  {
    code: '26',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    aliases: ['Dadra and Nagar Haveli', 'Dadra & Nagar Haveli', 'Daman and Diu', 'Daman & Diu', 'Dadra & Nagar Haveli and Daman & Diu'],
  },
  { code: '27', name: 'Maharashtra' },
  { code: '29', name: 'Karnataka' },
  { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' },
  { code: '32', name: 'Kerala', aliases: ['Keralam'] },
  { code: '33', name: 'Tamil Nadu' },
  { code: '34', name: 'Puducherry', aliases: ['Pondicherry'] },
  { code: '35', name: 'Andaman and Nicobar Islands', aliases: ['Andaman & Nicobar Islands', 'Andaman and Nicobar'] },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '38', name: 'Ladakh' },
];

const key = (s: string) => s.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z]+/g, ' ').trim();

const BY_KEY = new Map<string, { code: string; name: string }>();
for (const s of STATES) {
  for (const n of [s.name, ...(s.aliases ?? [])]) BY_KEY.set(key(n), { code: s.code, name: s.name });
}
const BY_CODE = new Map(STATES.map((s) => [s.code, s.name]));

/** Canonical name and GST code for a state as written in a report; unknown names are kept as written. */
export function resolveState(raw: string | undefined): { name: string; code: string | null } {
  const trimmed = (raw ?? '').trim().replace(/\s+/g, ' ');
  if (!trimmed || trimmed.toUpperCase() === 'NA') return { name: 'Not given', code: null };
  const hit = BY_KEY.get(key(trimmed));
  return hit ? { name: hit.name, code: hit.code } : { name: trimmed, code: null };
}

export function stateNameForGstin(gstin: string): string | null {
  return BY_CODE.get(gstin.slice(0, 2)) ?? null;
}
