import { strFromU8, unzipSync } from 'fflate';
import { Parser, type Handler } from 'htmlparser2';

interface Paragraph {
    heading?: number;
    runs: { text: string; bold: boolean; italic: boolean }[];
}
interface Sheet {
    name: string;
    rows: { index: number; values: string[] }[];
    columns: number;
}
export type OfficePreviewData = { paragraphs: Paragraph[] } | { sheets: Sheet[] };

const limit = '文档结构过大，请下载后查看';
const invalid = '文档结构不完整，无法预览';
/** 只解压正文与工作表。忽略媒体、宏和外部关系，不解释公式，不加载引用指向的文件。 */
function parts(data: Uint8Array, type: 'docx' | 'xlsx') {
    if (data.length < 22 || data.length > 20 * 1024 ** 2) throw new Error(invalid);
    let bytes = 0,
        files = 0;
    const selected = new Set<string>();
    return unzipSync(data, {
        filter: ({ name, originalSize, size }) => {
            if (++files > 4096) throw new Error(limit);
            if (
                type === 'docx'
                    ? name !== 'word/document.xml'
                    : !/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/sheet\d+\.xml)$/.test(
                          name
                      )
            )
                return false;
            if (selected.has(name)) throw new Error(invalid);
            selected.add(name);
            // 无压缩条目的实际拷贝长度由 size 决定，不能只相信 originalSize。
            bytes += Math.max(originalSize, size);
            if (selected.size > 103 || !Number.isSafeInteger(bytes) || bytes > 16 * 1024 ** 2) throw new Error(limit);
            return true;
        }
    });
}

function parseXML(data: Uint8Array, handlers: Partial<Handler>) {
    if (!data) throw new Error(invalid);
    let depth = 0,
        tags = 0;
    const parser = new Parser(
        {
            ...handlers,
            onopentag(name, attrs, implied) {
                if (++depth > 100 || ++tags > 400000) throw new Error(limit);
                handlers.onopentag?.(name, attrs, implied);
            },
            onclosetag(name, implied) {
                depth--;
                handlers.onclosetag?.(name, implied);
            }
        },
        { xmlMode: true }
    );
    parser.end(strFromU8(data));
}

function word(data: Uint8Array) {
    const paragraphs: Paragraph[] = [];
    let current: Paragraph | undefined,
        capture = false,
        bold = false,
        italic = false,
        runs = 0;
    function append(text: string) {
        if (!current) return;
        const last = current.runs.at(-1);
        if (last && last.bold === bold && last.italic === italic) last.text += text;
        else {
            if (++runs > 30000) throw new Error(limit);
            current.runs.push({ text, bold, italic });
        }
    }
    parseXML(data, {
        onopentag(name, attrs) {
            const value = attrs['w:val'];
            if (name === 'w:p') {
                current = { runs: [] };
                if (paragraphs.length >= 10000) throw new Error(limit);
                paragraphs.push(current);
            } else if (name === 'w:r') bold = italic = false;
            else if (name === 'w:t') capture = true;
            else if (name === 'w:b') bold = !['0', 'false', 'off'].includes(value);
            else if (name === 'w:i') italic = !['0', 'false', 'off'].includes(value);
            else if (name === 'w:tab') append('\t');
            else if (name === 'w:br' || name === 'w:cr') append('\n');
            else if (name === 'w:pStyle' && current && /^(Heading[1-6]|Title|[1-6])$/i.test(value))
                current.heading = Number(value.at(-1)) || 1;
        },
        ontext(text) {
            if (capture) append(text);
        },
        onclosetag(name) {
            if (name === 'w:t') capture = false;
            if (name === 'w:p') current = undefined;
        }
    });
    if (!paragraphs.length) throw new Error(invalid);
    return { paragraphs };
}

function workbook(files: Record<string, Uint8Array>) {
    const links = new Map<string, string>();
    parseXML(files['xl/_rels/workbook.xml.rels'], {
        onopentag(name, attrs) {
            if (name !== 'Relationship' || attrs.TargetMode === 'External') return;
            const path = attrs.Target?.replace(/^\/?xl\//, '');
            if (/^worksheets\/sheet\d+\.xml$/.test(path)) links.set(attrs.Id, 'xl/' + path);
        }
    });
    const strings: string[] = [];
    let reading = false;
    if (files['xl/sharedStrings.xml'])
        parseXML(files['xl/sharedStrings.xml'], {
            onopentag(name) {
                if (name === 'si') strings.push('');
                if (name === 't') reading = true;
            },
            ontext(text) {
                if (reading && strings.length) strings[strings.length - 1] += text;
            },
            onclosetag(name) {
                if (name === 't') reading = false;
            }
        });
    const sheets: Sheet[] = [];
    const seen = new Set<string>();
    let cells = 0,
        chars = 0;
    parseXML(files['xl/workbook.xml'], {
        onopentag(name, attrs) {
            if (name !== 'sheet') return;
            const path = links.get(attrs['r:id']);
            if (!path) return;
            if (seen.has(path)) throw new Error(invalid);
            seen.add(path);
            const sheet: Sheet = { name: attrs.name || '工作表 ' + (sheets.length + 1), rows: [], columns: 0 };
            let column = 0,
                value = '',
                type = '',
                formula = '',
                capture = '';
            parseXML(files[path], {
                onopentag(tag, a) {
                    if (tag === 'row') {
                        sheet.rows.push({ index: Number(a.r) || sheet.rows.length + 1, values: [] });
                        if (sheet.rows.length > 50000) throw new Error(limit);
                        column = 0;
                    }
                    if (tag === 'c') {
                        if (++cells > 100000) throw new Error(limit);
                        const ref = a.r?.match(/^[A-Z]+/)?.[0];
                        if (ref)
                            column = Array.from(ref).reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
                        if (column >= 256) throw new Error(limit);
                        value = formula = '';
                        type = a.t;
                    }
                    if (['v', 't', 'f'].includes(tag)) capture = tag;
                },
                ontext(text) {
                    if (capture === 'f') formula += text;
                    else if (capture) value += text;
                },
                onclosetag(tag) {
                    if (tag === capture) capture = '';
                    if (tag !== 'c') return;
                    const row = sheet.rows.at(-1);
                    if (!row) throw new Error(invalid);
                    if (type === 's') value = strings[Number(value)] ?? '';
                    else if (type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
                    if (!value && formula) value = '=' + formula;
                    chars += value.length;
                    if (chars > 4000000) throw new Error(limit);
                    row.values[column++] = value;
                    sheet.columns = Math.max(sheet.columns, column);
                }
            });
            sheets.push(sheet);
        }
    });
    if (!sheets.length) throw new Error(invalid);
    return { sheets };
}

export function parseOffice(data: Uint8Array, type: 'docx' | 'xlsx'): OfficePreviewData {
    const files = parts(data, type);
    return type === 'docx' ? word(files['word/document.xml']) : workbook(files);
}

export function columnName(index: number) {
    let letters = '';
    for (let i = index + 1; i > 0; i = Math.floor((i - 1) / 26))
        letters = String.fromCharCode(65 + ((i - 1) % 26)) + letters;
    return letters;
}
