// The six sports a club can pick. The 3D world builds its main field, posts and ball from this.
export type SportCode = 'afl' | 'cricket' | 'rugby' | 'soccer' | 'netball' | 'basketball';

export interface Sport {
  code: SportCode;
  label: string; // stored in the club profile and shown in the header
  field: string; // what the main ground becomes
}

export const SPORTS: Sport[] = [
  { code: 'afl', label: 'AFL', field: 'An oval with four posts at each end' },
  { code: 'cricket', label: 'Cricket', field: 'An oval with a centre pitch, stumps and sight screens' },
  { code: 'rugby', label: 'Rugby', field: 'A rectangular pitch with H-shaped posts' },
  { code: 'soccer', label: 'Soccer', field: 'A rectangular pitch with goals and nets at each end' },
  { code: 'netball', label: 'Netball', field: 'Two netball courts with goal rings' },
  { code: 'basketball', label: 'Basketball', field: 'Two outdoor courts with hoops' },
];

// Older profiles hold free text such as "Australian Rules Football & Netball": read it as the first sport named.
export function sportCodeOf(sport: string | undefined): SportCode {
  const s = (sport ?? '').toLowerCase();
  const hits = SPORTS.map((x) => ({ code: x.code, at: s.search(
    x.code === 'afl' ? /afl|aussie rules|australian rules|footy/ : x.code === 'cricket' ? /cricket/ : x.code === 'rugby' ? /rugby/ : x.code === 'soccer' ? /soccer|futsal/ : x.code === 'netball' ? /netball/ : /basketball/,
  ) })).filter((h) => h.at >= 0).sort((a, b) => a.at - b.at);
  return hits[0]?.code ?? 'afl';
}

export const sportOf = (sport: string | undefined): Sport => SPORTS.find((x) => x.code === sportCodeOf(sport)) ?? SPORTS[0];
