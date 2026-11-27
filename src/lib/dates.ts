/** Data local do navegador (YYYY-MM-DD), sem deslocamento de UTC. */
export const todayISO = (): string => new Date().toLocaleDateString('en-CA');

export function addDaysISO(n: number, from = todayISO()): string {
  const d = new Date(from + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const monthStartISO = (): string => todayISO().slice(0, 8) + '01';
