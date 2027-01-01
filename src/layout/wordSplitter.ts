// src/layout/wordSplitter.ts
import jsPDF from 'jspdf';
import { ParsedElement } from '../types/parsedElement';
import { TextStyle, StyledWordInfo } from '../types/styledWordInfo';
import { RenderStore } from '../store/renderStore';
import { calculateImageDimensions } from '../utils/image-utils';

/**
 * Maps a ParsedElement type string to a TextStyle.
 */
export const resolveStyle = (
    type: string,
    parentStyle?: TextStyle,
): TextStyle => {
    switch (type) {
        case 'strong':
            return parentStyle === 'italic' ? 'bolditalic' : 'bold';
        case 'em':
            return parentStyle === 'bold' ? 'bolditalic' : 'italic';
        case 'codespan':
            return 'codespan';
        default:
            return parentStyle ?? 'normal';
    }
};

/**
 * Measures the width of `text` rendered with `style`, including jsPDF charSpace.
 */
export const measureStyledWidth = (
    doc: jsPDF,
    text: string,
    style: TextStyle,
    store: RenderStore,
): number => {
    const savedFont = doc.getFont();
    const savedSize = doc.getFontSize();
    applyStyleToDoc(doc, style, store);
    const charSpace = doc.getCharSpace?.() ?? 0;
    const width = doc.getTextWidth(text) + text.length * charSpace;
    doc.setFont(savedFont.fontName, savedFont.fontStyle);
    doc.setFontSize(savedSize);
    return width;
};

/**
 * Applies a TextStyle to the jsPDF document.
 */
export const applyStyleToDoc = (
    doc: jsPDF,
    style: TextStyle,
    store: RenderStore,
): void => {
    const curFont = doc.getFont().fontName;
    const curSize = doc.getFontSize();
    const boldFont = store.options.font.bold?.name || curFont;
    const regularFont = store.options.font.regular?.name || curFont;
    const italicFont = store.options.font.italic || {
        name: regularFont,
        style: 'italic',
    };
    const boldItalicFont = store.options.font.boldItalic || {
        name: italicFont.name,
        style: 'bolditalic',
    };
    const codeFont = store.options.font.code || {
        name: 'courier',
        style: 'normal',
    };

    switch (style) {
        case 'bold':
            doc.setFont(boldFont, store.options.font.bold?.style || 'bold');
            break;
        case 'italic':
            doc.setFont(italicFont.name, italicFont.style);
            break;
        case 'bolditalic':
            doc.setFont(boldItalicFont.name, boldItalicFont.style);
            break;
        case 'codespan':
            doc.setFont(codeFont.name, codeFont.style);
            doc.setFontSize(
                curSize * (store.options.codespan?.fontSizeScale ?? 0.88),
            );
            break;
        default:
            doc.setFont(
                regularFont,
                store.options.font.regular?.style || 'normal',
            );
            break;
    }
};

/**
 * Flattens a ParsedElement tree into a flat array of StyledWordInfo.
 * This is the single source of truth for converting AST → layout words.
 *
 * Iterative: an explicit frame stack replaces the old per-`items` recursion,
 * so arbitrarily deep inline nesting (e.g. alternating `<b>`/`<em>` wrappers
 * the parser cannot collapse) cannot overflow the call stack. Each frame's
 * `baseLength` reproduces the old recursion's frame-local `result`: a
 * leading-space/soft-break flag touches the previous word only when this
 * frame itself has already produced a word, not merely because an enclosing
 * frame did. Output order and word objects are unchanged.
 */
export const flattenToWords = (
    doc: jsPDF,
    elements: ParsedElement[],
    store: RenderStore,
    parentStyle: TextStyle = 'normal',
    isLink = false,
    href?: string,
    isStrikethrough = false,
): StyledWordInfo[] => {
    const result: StyledWordInfo[] = [];

    interface Frame {
        elements: ParsedElement[];
        index: number;
        style: TextStyle;
        isLink: boolean;
        href: string | undefined;
        isStruck: boolean;
        baseLength: number;
    }
    const stack: Frame[] = [
        {
            elements,
            index: 0,
            style: parentStyle,
            isLink,
            href,
            isStruck: isStrikethrough,
            baseLength: 0,
        },
    ];

    while (stack.length > 0) {
        const frame = stack[stack.length - 1];
        if (frame.index >= frame.elements.length) {
            stack.pop();
            continue;
        }
        const el = frame.elements[frame.index++];
        const style = resolveStyle(el.type, frame.style);
        const elIsLink = el.type === 'link' || frame.isLink;
        const elHref = el.href || frame.href;
        const elStruck = el.type === 'del' || frame.isStruck;

        // Renders nothing by design (e.g. a link reference definition).
        if (el.type === 'noop') continue;

        // Blank-line tokens contribute nothing when blank lines are collapsed.
        if (
            el.type === 'space' &&
            store.options.spacing?.blankLines === 'collapse'
        ) {
            continue;
        }

        if (el.type === 'br') {
            result.push({ text: '', width: 0, style, isBr: true });
            continue;
        }

        if (el.type === 'image') {
            const { finalWidth, finalHeight } = calculateImageDimensions(
                doc,
                el,
                store.options.page.maxContentWidth,
                store.options.page.maxContentHeight -
                    store.options.page.topmargin,
                store.options.page.unit || 'mm',
            );
            result.push({
                text: '',
                width: finalWidth,
                style,
                isLink: elIsLink,
                href: elHref,
                isImage: true,
                imageElement: el,
                imageHeight: finalHeight,
            });
            continue;
        }

        if (el.items && el.items.length > 0) {
            stack.push({
                elements: el.items,
                index: 0,
                style,
                isLink: elIsLink,
                href: elHref,
                isStruck: elStruck,
                baseLength: result.length,
            });
            continue;
        }

        const text = el.content || el.text || '';
        if (!text) continue;

        // Preserve leading space as trailing-space flag on previous word
        if (/^\s/.test(text) && result.length > frame.baseLength) {
            result[result.length - 1].hasTrailingSpace = true;
        }

        if (style === 'codespan') {
            const trimmed = text.trim();
            if (trimmed) {
                result.push({
                    text: trimmed,
                    width: measureStyledWidth(doc, trimmed, style, store),
                    style,
                    isLink: elIsLink,
                    href: elHref,
                    linkColor: elIsLink
                        ? store.options.link?.linkColor || [0, 0, 255]
                        : undefined,
                    linkUnderline: elIsLink
                        ? store.options.link?.underline ?? false
                        : undefined,
                    hasTrailingSpace: /\s$/.test(text),
                    isStrikethrough: elStruck,
                });
            }
            continue;
        }

        // A single newline is a hard break by default. CommonMark treats it as
        // a space; `breaks: false` opts into that.
        const hardBreaks = store.options.breaks ?? true;

        // Split on newlines for hard breaks, then on whitespace for words
        const lines = text.split('\n');
        for (let li = 0; li < lines.length; li++) {
            const words = lines[li]
                .trim()
                .split(/[ \t\r\v\f]+/)
                .filter(Boolean);
            for (let wi = 0; wi < words.length; wi++) {
                const isLastInLine = wi === words.length - 1;
                result.push({
                    text: words[wi],
                    width: measureStyledWidth(doc, words[wi], style, store),
                    style,
                    isLink: elIsLink,
                    href: elHref,
                    linkColor: elIsLink
                        ? store.options.link?.linkColor || [0, 0, 255]
                        : undefined,
                    linkUnderline: elIsLink
                        ? store.options.link?.underline ?? false
                        : undefined,
                    hasTrailingSpace: !isLastInLine || /[ \t]$/.test(lines[li]),
                    isStrikethrough: elStruck,
                });
            }
            if (li < lines.length - 1) {
                if (hardBreaks) {
                    result.push({ text: '', width: 0, style, isBr: true });
                } else if (result.length > frame.baseLength) {
                    // Soft break: the newline becomes a word separator.
                    result[result.length - 1].hasTrailingSpace = true;
                }
            }
        }
    }

    return result;
};
