import { describe, expect, it, vi } from 'vitest';
import { MdTextRender } from '../../src/index';
import { goldenOptions, recordDoc } from '../golden/recorder';

describe('opt-in manual Markdown page breaks', () => {
    const breakLine = '<!-- pagebreak -->';

    it('starts the next section on a new page via the page break handler', async () => {
        const { doc, transcript } = recordDoc();
        const handler = vi.fn((pdf) => pdf.addPage());
        await MdTextRender(
            doc,
            `First section\n\n${breakLine}\n\n# Second section`,
            goldenOptions({ pageBreaks: true, pageBreakHandler: handler }),
        );
        expect(doc.getNumberOfPages()).toBe(2);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(transcript()).toContain('Second');
    });

    it('does not add blank pages for leading, repeated or trailing markers', async () => {
        const { doc } = recordDoc();
        await MdTextRender(
            doc,
            `${breakLine}\n\nOne\n\n${breakLine}\n${breakLine}\n\nTwo\n\n${breakLine}`,
            goldenOptions({ pageBreaks: true }),
        );
        expect(doc.getNumberOfPages()).toBe(2);
    });

    it('ignores and warns about markers inside lists, quotes and tables', async () => {
        const { doc } = recordDoc();
        const result = await MdTextRender(
            doc,
            `- ${breakLine}\n  Item\n\n> ${breakLine}\n> Quote\n\n| A | B |\n| -- | -- |\n| ${breakLine} | Table |`,
            goldenOptions({ pageBreaks: true, silent: true }),
        );
        expect(doc.getNumberOfPages()).toBe(1);
        expect(result.warnings.filter((warning) => warning.code === 'PAGE_BREAK_IGNORED')).toHaveLength(3);
    });

    it('keeps code literal and inline comments from breaking pages', async () => {
        const { doc, transcript } = recordDoc();
        await MdTextRender(doc, `\`\`\`md\n${breakLine}\n\`\`\`\n\nText ${breakLine} after`, goldenOptions({ pageBreaks: true }));
        expect(doc.getNumberOfPages()).toBe(1);
        expect(transcript()).toContain('pagebreak');
    });

    it('does not change default rendering', async () => {
        const input = `First\n\n${breakLine}\n\nSecond`;
        const a = recordDoc();
        const b = recordDoc();
        await MdTextRender(a.doc, input, goldenOptions({ pageBreaks: false }));
        await MdTextRender(b.doc, input, goldenOptions());
        expect(a.transcript()).toBe(b.transcript());
        expect(a.doc.getNumberOfPages()).toBe(1);
    });
});
