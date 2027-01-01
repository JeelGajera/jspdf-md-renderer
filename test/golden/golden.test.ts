import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MdTextRender } from '../../src/index';
import { goldenOptions, recordDoc } from './recorder';

/**
 * Golden layout regression suite.
 *
 * Each fixture is rendered through a real jsPDF instance and its full drawing
 * transcript — every glyph run, rule, box and image, with coordinates — is
 * snapshotted. Any change that moves content on the page shows up here as a
 * diff with exact before/after positions.
 *
 * When a change intentionally alters layout, review the snapshot diff carefully
 * before running `vitest -u`. The diff is the record of what the change did to
 * user-visible output.
 */

const FIXTURE_DIR = join(__dirname, 'fixtures');

const fixtures = readdirSync(FIXTURE_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

describe('golden layout snapshots', () => {
    it('has a fixture corpus', () => {
        expect(fixtures.length).toBeGreaterThan(15);
    });

    for (const fixture of fixtures) {
        it(`renders ${fixture} identically`, async () => {
            const markdown = readFileSync(join(FIXTURE_DIR, fixture), 'utf-8');
            const { doc, transcript } = recordDoc();

            let endY = -1;
            await MdTextRender(
                doc,
                markdown,
                goldenOptions({ endCursorYHandler: (y) => (endY = y) }),
            );

            const pages = (
                doc.internal as unknown as { getNumberOfPages: () => number }
            ).getNumberOfPages();

            await expect(
                `pages: ${pages}\nendY: ${endY.toFixed(3)}\n\n${transcript()}`,
            ).toMatchFileSnapshot(`./__snapshots__/${fixture}.txt`);
        });
    }
});

describe('golden manual page breaks', () => {
    it('starts the next section on a fresh page when enabled', async () => {
        const markdown = readFileSync(join(FIXTURE_DIR, '23-manual-page-break.md'), 'utf-8');
        const { doc, transcript } = recordDoc();
        await MdTextRender(doc, markdown, goldenOptions({ pageBreaks: true }));
        expect(doc.getNumberOfPages()).toBe(2);
        await expect(transcript()).toMatchFileSnapshot('./__snapshots__/manual-page-break-enabled.txt');
    });
});

describe('golden snapshots with decorations', () => {
    it('renders a multi-page document with header and footer', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '18-page-break.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc();

        await MdTextRender(
            doc,
            markdown,
            goldenOptions({
                header: { text: 'Quarterly Report', align: 'center' },
                footer: { showPageNumbers: true, align: 'right' },
            }),
        );

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/decorations.txt',
        );
    });

    /**
     * The corrected spacing and soft-break behaviour, which becomes the default
     * in the next major. Pinning it now means flipping those defaults is a
     * reviewable snapshot diff rather than an unbounded change.
     */
    it('renders with blank lines collapsed and CommonMark soft breaks', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '16-blank-line-spacing.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc();

        await MdTextRender(
            doc,
            markdown,
            goldenOptions({
                spacing: { blankLines: 'collapse' },
                breaks: false,
            }),
        );

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/next-defaults-spacing.txt',
        );
    });

    it('renders soft breaks as spaces when breaks is false', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '17-soft-breaks.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc();

        await MdTextRender(doc, markdown, goldenOptions({ breaks: false }));

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/next-defaults-breaks.txt',
        );
    });

    /**
     * Margin-derived geometry. Pinned so a change to the derivation shows up as
     * coordinate movement rather than passing silently.
     */
    it('renders with margin-derived geometry on A4', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '22-mixed-document.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc();

        await MdTextRender(doc, markdown, {
            page: { margin: { top: 20, right: 25, bottom: 20, left: 25 } },
            font: { regular: { name: 'helvetica', style: 'normal' } },
        });

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/margin-a4.txt',
        );
    });

    it('renders with margin-derived geometry on Letter in landscape', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '18-page-break.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc({
            unit: 'pt',
            format: 'letter',
            orientation: 'landscape',
        });

        await MdTextRender(doc, markdown, {
            page: {
                unit: 'pt',
                margin: { top: 40, right: 40, bottom: 40, left: 40 },
                defaultFontSize: 11,
                indent: 20,
            },
            font: { regular: { name: 'helvetica', style: 'normal' } },
        });

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/margin-letter-landscape.txt',
        );
    });

    it('renders a themed document exercising the styling options', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '22-mixed-document.md'),
            'utf-8',
        );
        const { doc, transcript } = recordDoc();

        await MdTextRender(
            doc,
            markdown,
            goldenOptions({
                heading: { h1: 26, h2: 20, color: '#1A365D', bottomSpacing: 4 },
                paragraph: { color: '#2D3748', bottomSpacing: 4 },
                blockquote: { barColor: '#4A90D9', barWidth: 2 },
                codeBlock: { backgroundColor: '#F6F8FA', padding: 5 },
                content: { textAlignment: 'left' },
            }),
        );

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/themed.txt',
        );
    });
});

describe('golden snapshots with link underline opt-in (issue #104)', () => {
    /**
     * Pins the opt-in `link.underline` geometry — including the styled-link
     * cases (bold, inline-code-first, inline-code-last) — as a full drawing
     * transcript, so any future baseline change shows up as a coordinate
     * diff rather than passing silently.
     */
    it('renders underlined plain, bold and codespan links', async () => {
        const { doc, transcript } = recordDoc();

        await MdTextRender(
            doc,
            [
                '[plain link](https://example.com)',
                '',
                '[multi word link here](https://example.com)',
                '',
                '[**bold** and plain](https://example.com)',
                '',
                '[`code` plain](https://example.com)',
                '',
                '[plain `code`](https://example.com)',
            ].join('\n'),
            goldenOptions({ link: { underline: true } }),
        );

        await expect(transcript()).toMatchFileSnapshot(
            './__snapshots__/link-underline.txt',
        );
    });
});

describe('table page margins (issue #82)', () => {
    /**
     * A multi-page table must stay inside the requested content area when
     * `page.margin` is set. autotable used to apply its own top/bottom
     * margins, so continuation pages started above the top margin and rows
     * ran into the bottom margin. With legacy geometry fields the previous
     * behaviour is kept, so this only pins the explicit-margin case.
     */
    it('keeps table rows inside the content area on every page', async () => {
        const markdown = readFileSync(
            join(FIXTURE_DIR, '21-table-margins.md'),
            'utf-8',
        );
        const { doc, ops, transcript } = recordDoc();

        // Raw options (not goldenOptions): goldenOptions pins legacy geometry
        // fields, which win over margin derivation. Here we want the explicit
        // `page.margin` path, exactly as in the "margin-a4" test above.
        await MdTextRender(doc, markdown, {
            page: { margin: { top: 40, bottom: 40, left: 20, right: 20 } },
            font: { regular: { name: 'helvetica', style: 'normal' } },
        });

        const pages = (
            doc.internal as unknown as { getNumberOfPages: () => number }
        ).getNumberOfPages();
        expect(pages).toBeGreaterThan(2);

        // Content area on A4 (297 mm tall) with 40 mm top/bottom margins.
        const contentTop = 40;
        const contentBottom = 257;
        const outOfBounds = ops.filter(
            (op) =>
                op.op === 'text' &&
                typeof op.y === 'number' &&
                (op.y < contentTop - 0.001 || op.y > contentBottom + 0.001),
        );
        expect(outOfBounds).toEqual([]);

        await expect(`pages: ${pages}\n\n${transcript()}`).toMatchFileSnapshot(
            './__snapshots__/21-table-margins-explicit-margin.txt',
        );
    });
});
