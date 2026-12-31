export type HeaderRow = { name: string; value?: string };

export function headerValues(rows: HeaderRow[] = []) {
    return Object.fromEntries(rows.map(({ name, value }) => [name.trim(), value?.trim() ?? '']));
}
