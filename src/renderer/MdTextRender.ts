import jsPDF from 'jspdf';
import { MdTokenType } from '../enums/mdTokenType';
import { MdTextParser } from '../parser/MdTextParser';
import { ParsedElement } from '../types/parsedElement';
import { RenderOption, RenderResult } from '../types/renderOption';
import { ComponentName } from '../types/components';
import { RenderWarnings } from '../store/renderWarnings';
import { SecurityViolation } from '../types/security';
import {
    renderHeading,
    renderHR,
    renderList,
    renderListItem,
    renderParagraph,
    renderRawItem,
    renderCodeBlock,
    renderBlockquote,
    renderImage,
    renderTable,
} from './components';
import { renderInlineContent } from '../layout';
import { RenderStore } from '../store/renderStore';
import { prefetchImages } from '../utils/image-utils';
import { validateOptions } from '../utils/options-validation';
import { getCharHight, withSavedGraphicsState } from '../utils/doc-helpers';
import {
    HandlePageBreaks,
    markPageContentStart,
} from '../utils/handlePageBreak';
import { applyPageDecorations } from '../utils/pageDecorations';
import { attachRenderWarnings } from '../security/security-policy';
import {
    createTimeoutGuard,
    enforceMarkdownLimits,
    enforceNestedDepthAndImageCount,
} from '../security/security-guards';
import {
    applyLinkPolicy,
    convertBlockedImagesToPlaceholder,
    convertUnloadableImagesToAltText,
} from '../security/security-transforms';
import { buildOutline } from '../utils/outline';
import { resolveAnchorLinks } from '../utils/headingAnchors';

/**
 * Renders markdown into a jsPDF document.
 *
 * @param doc - The jsPDF document.
 * @param text - The markdown content to render.
 * @param options - The render options (fonts, page margins, etc.).
 * @returns A summary of the render, including anything that could not be drawn.
 */
export const MdTextRender = async (
    doc: jsPDF,
    text: string,
    options: RenderOption,
): Promise<RenderResult> => {
    const validOptions = validateOptions(options, doc);
    const security = validOptions.security || {};
    const guardTimeout = createTimeoutGuard(security);

    const violations: SecurityViolation[] = [];
    // `security` is the merged copy `normalizeSecurityOptions` produced, never
    // the caller's own object, so wrapping the handler here cannot leak back
    // into options the caller intends to reuse across renders.
    const callerViolationHandler = security.onSecurityViolation;
    security.onSecurityViolation = (violation) => {
        violations.push(violation);
        callerViolationHandler?.(violation);
    };

    const warnings = new RenderWarnings({
        listener: validOptions.onWarning,
        logToConsole: !validOptions.silent,
    });
    // Lets the security helpers report through the same collector, so `silent`
    // and `onWarning` cover them too.
    attachRenderWarnings(security, warnings);

    enforceMarkdownLimits(text, security);
    guardTimeout();

    const store = new RenderStore(validOptions, warnings);
    markPageContentStart(doc, store);
    // Rendering twice into the same document used to stamp the header and
    // footer onto every page again, doubling them on the pages the earlier
    // call had already decorated.
    const currentPage = () =>
        (
            doc as unknown as {
                internal: { getCurrentPageInfo: () => { pageNumber: number } };
            }
        ).internal?.getCurrentPageInfo?.()?.pageNumber ?? 1;
    const firstPage = currentPage();
    const parsedElements = await MdTextParser(
        text,
        warnings,
        validOptions.pageBreaks,
    );
    guardTimeout();

    enforceNestedDepthAndImageCount(parsedElements, security, warnings);
    await applyLinkPolicy(parsedElements, security);
    await prefetchImages(parsedElements, security, warnings);
    guardTimeout();

    if (security.enabled && security.violationMode === 'placeholder') {
        convertBlockedImagesToPlaceholder(parsedElements, security);
    }

    // Any image still without data could not be loaded. Fall back to its alt
    // text rather than dropping the content silently.
    convertUnloadableImagesToAltText(parsedElements);

    /**
     * Runs the caller's override for a block if they supplied one, otherwise
     * the built-in renderer.
     *
     * An override that throws must not lose the block: the failure is reported
     * and the built-in runs instead, unless the override already invoked it.
     */
    const withOverride = (
        name: ComponentName,
        element: ParsedElement,
        indentLevel: number,
        store: RenderStore,
        builtIn: () => void,
    ) => {
        const override = validOptions.components?.[name];
        if (!override) {
            builtIn();
            return;
        }

        const indent = indentLevel * validOptions.page.indent;
        let builtInRan = false;
        const next = () => {
            if (builtInRan) return;
            builtInRan = true;
            builtIn();
        };

        try {
            const returned: unknown = override({
                doc,
                element,
                indentLevel,
                indent,
                x: store.X + indent,
                y: store.Y,
                maxWidth: validOptions.page.maxContentWidth - indent,
                store,
                options: validOptions,
                next,
                render: (child, level = indentLevel) =>
                    renderElement(child, level, store),
            });

            // Rendering is synchronous, so anything an override does after an
            // await lands once the document is already finished. Failing
            // loudly here beats content that silently goes missing.
            if (
                returned &&
                typeof (returned as PromiseLike<unknown>).then === 'function'
            ) {
                store.warn({
                    code: 'COMPONENT_OVERRIDE_FAILED',
                    message:
                        `The '${name}' component override returned a promise. ` +
                        'Component renderers must be synchronous; anything ' +
                        'awaited inside one runs after the document is ' +
                        'complete and will not appear in the output.',
                    context: name,
                });
            }
        } catch (error) {
            store.warn({
                code: 'COMPONENT_OVERRIDE_FAILED',
                message:
                    `The '${name}' component override threw: ${String(error)}. ` +
                    'The built-in renderer was used instead.',
                context: name,
            });
            // Only if the override had not already drawn the block.
            next();
        }
    };

    const renderElement = (
        element: ParsedElement,
        indentLevel: number = 0,
        store: RenderStore,
        hasRawBullet: boolean = false,
        start: number = 0,
        ordered: boolean = false,
    ) => {
        const indent = indentLevel * validOptions.page.indent;

        switch (element.type) {
            case MdTokenType.Heading:
                withOverride('heading', element, indentLevel, store, () =>
                    renderHeading(doc, element, indent, store),
                );
                break;
            case MdTokenType.Paragraph:
                withOverride('paragraph', element, indentLevel, store, () =>
                    renderParagraph(doc, element, indent, store, renderElement),
                );
                break;
            case MdTokenType.List:
                withOverride('list', element, indentLevel, store, () =>
                    renderList(doc, element, indentLevel, store, renderElement),
                );
                break;
            case MdTokenType.ListItem:
                withOverride('listItem', element, indentLevel, store, () =>
                    renderListItem(
                        doc,
                        element,
                        indentLevel,
                        store,
                        renderElement,
                        start,
                        ordered,
                    ),
                );
                break;
            case MdTokenType.Hr:
                withOverride('hr', element, indentLevel, store, () =>
                    renderHR(doc, store),
                );
                break;
            case MdTokenType.Code:
                withOverride('code', element, indentLevel, store, () =>
                    renderCodeBlock(doc, element, indentLevel, store),
                );
                break;
            // Renders nothing by design (e.g. link reference definitions).
            case MdTokenType.Noop:
                break;
            case MdTokenType.Space:
                // Historically these blank-line tokens fell through to the raw
                // renderer and added a line of space on top of the configured
                // spacing.* values, so the spacing options never fully
                // determined the gap between blocks. 'collapse' opts out.
                if (validOptions.spacing?.blankLines === 'collapse') break;
                renderRawItem(
                    doc,
                    { type: MdTokenType.Raw, content: element.content },
                    indentLevel,
                    store,
                    hasRawBullet,
                    renderElement,
                    start,
                    ordered,
                    validOptions.content?.textAlignment === 'justify',
                );
                break;
            case MdTokenType.Strong:
            case MdTokenType.Em:
            case MdTokenType.Del:
            case MdTokenType.CodeSpan:
            case MdTokenType.Link:
                renderInlineContent(
                    doc,
                    [element],
                    store.X + indent,
                    store.Y,
                    validOptions.page.maxContentWidth - indent,
                    store,
                );
                break;
            case MdTokenType.Blockquote:
                withOverride('blockquote', element, indentLevel, store, () =>
                    renderBlockquote(
                        doc,
                        element,
                        indentLevel,
                        store,
                        renderElement,
                    ),
                );
                break;
            case MdTokenType.Image:
                withOverride('image', element, indentLevel, store, () =>
                    renderImage(doc, element, indentLevel, store),
                );
                break;
            case MdTokenType.Br: {
                store.updateX(validOptions.page.xpading, 'set');
                const brHeight =
                    getCharHight(doc) *
                    validOptions.page.defaultLineHeightFactor;

                // Check if the break pushes us off the page
                if (store.Y + brHeight > validOptions.page.maxContentHeight) {
                    HandlePageBreaks(doc, store);
                } else {
                    store.updateY(brHeight, 'add');
                }
                store.recordContentY();
                break;
            }
            case MdTokenType.Table:
                withOverride('table', element, indentLevel, store, () =>
                    renderTable(doc, element, indentLevel, store),
                );
                break;
            case MdTokenType.Raw:
            case MdTokenType.Text:
                renderRawItem(
                    doc,
                    element,
                    indentLevel,
                    store,
                    hasRawBullet,
                    renderElement,
                    start,
                    ordered,
                    validOptions.content?.textAlignment === 'justify',
                );
                break;
            default:
                // The element is not drawn, so this is content loss.
                store.warn({
                    code: 'UNSUPPORTED_ELEMENT',
                    message:
                        `Unsupported element type '${element.type}' was skipped. ` +
                        'If it should be supported, please open an issue at ' +
                        'https://github.com/JeelGajera/jspdf-md-renderer/issues',
                    context: element.type,
                    droppedNodes: 1,
                });
                break;
        }
    };

    // Drawing changes the graphics state (task-list checkboxes set the draw
    // color and line width, code spans set the fill color, ...). Restore
    // whatever the caller had configured so content they draw afterwards is
    // unaffected. Font, size and text color are intentionally left at the body
    // values. See issue #75.
    withSavedGraphicsState(doc, () => {
        let contentPage =
            store.Y > validOptions.page.topmargin ? firstPage : undefined;
        let pendingBreak = false;
        let afterMarker = false;
        for (const item of parsedElements) {
            guardTimeout();
            if (validOptions.pageBreaks) {
                if (item.type === MdTokenType.PageBreak) {
                    pendingBreak = contentPage === currentPage();
                    afterMarker = true;
                    continue;
                }
                const spacing =
                    item.type === MdTokenType.Space ||
                    item.type === MdTokenType.Noop;
                if (afterMarker && spacing) continue;
                if (!spacing) {
                    if (pendingBreak && contentPage === currentPage()) {
                        HandlePageBreaks(doc, store);
                    }
                    pendingBreak = false;
                    afterMarker = false;
                    renderElement(item, 0, store);
                    contentPage = currentPage();
                    continue;
                }
            }
            renderElement(item, 0, store);
        }

        applyPageDecorations(doc, validOptions, firstPage);
    });
    // Opt-in PDF bookmarks: one nested outline entry per heading.
    buildOutline(doc, store.outlineEntries);
    // `#anchor` links are created here, once every heading position is known,
    // so links pointing at headings drawn later in the document resolve too.
    resolveAnchorLinks(doc, store);
    validOptions.endCursorYHandler(store.Y);

    const lastPage =
        (
            doc as unknown as {
                internal: { getNumberOfPages: () => number };
            }
        ).internal?.getNumberOfPages?.() ?? firstPage;

    return {
        endY: store.Y,
        startPage: firstPage,
        pageCount: Math.max(0, lastPage - firstPage + 1),
        warnings: warnings.list(),
        droppedNodes: warnings.droppedNodes,
        violations,
    };
};
