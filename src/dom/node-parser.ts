import {CSSParsedDeclaration} from '../css';
import {ElementContainer, FLAGS} from './element-container';
import {TextContainer} from './text-container';
import {ImageElementContainer} from './replaced-elements/image-element-container';
import {CanvasElementContainer} from './replaced-elements/canvas-element-container';
import {SVGElementContainer} from './replaced-elements/svg-element-container';
import {LIElementContainer} from './elements/li-element-container';
import {OLElementContainer} from './elements/ol-element-container';
import {InputElementContainer} from './replaced-elements/input-element-container';
import {SelectElementContainer} from './elements/select-element-container';
import {TextareaElementContainer} from './elements/textarea-element-container';
import {IFrameElementContainer} from './replaced-elements/iframe-element-container';
import {Context} from '../core/context';
import {AnchorElementContainer} from './elements/anchor-element-container';
import {WORD_BREAK} from '../css/property-descriptors/word-break';
import {Bounds} from '../css/layout/bounds';
import {TextBounds} from '../css/layout/text';

const LIST_OWNERS = ['OL', 'UL', 'MENU'];
const EPS = 0.01;

// TODO: move to options
const useTextSplitDnc = '*'.charCodeAt(0) === 42; // to avoid trim from dist build

/**
 * Custom getClientRects() implementation with combining adjacent rects
 * @param range source of client rects
 */
const getClientRects = (range: Range): DOMRect[] => {
    return Array.from(range.getClientRects()).reduce((res: DOMRect[], rect: DOMRect) => {
        if (res.length > 0) {
            const prevRect: DOMRect = res[res.length - 1];
            if (Math.abs(prevRect.x + prevRect.width - rect.x) < EPS && Math.abs(prevRect.y - rect.y) < EPS) {
                prevRect.width += rect.width;
            } else {
                res.push(rect);
            }
        } else {
            res.push(rect);
        }

        return res;
    }, []);
};

/**
 * Split text node into multiple text nodes according to visual line wraps
 * @param textNode Text node to split
 * @param range pre-created Range
 * @see splitTextByLineWrapsDnc()
 */
const splitTextByLineWrapsLinear = (textNode: Text, range: Range): Text[] => {
    range.selectNodeContents(textNode);
    if (getClientRects(range).length < 2) {
        return [textNode];
    }

    const textNodes: Text[] = [];
    let i = 0;
    while (textNode && ++i <= textNode.data.length) {
        range.setEnd(textNode, i);
        if (getClientRects(range).length > 1) {
            textNode = textNode.splitText(i - 1);
            textNodes.push(textNode.previousSibling as Text);
            range.selectNodeContents(textNode);
            i = 0;
        }
    }

    if (textNode.data.length) {
        textNodes.push(textNode);
    }

    return textNodes;
};

/**
 * Splits text node into multiple nodes with exactly 1 client rectangle (core recursion method)
 * @param textNode Text node to split
 * @param range pre-created Range
 * @see splitTextByLineWrapsDnc()
 */
const splitTextIntoSingleRectNodes = (textNode: Text, range: Range): Text[] => {
    if (!textNode.data) {
        return [];
    }

    range.selectNodeContents(textNode);

    // this is the most expensive operation, that should be minimized
    const clientRects = getClientRects(range);

    // filtering empty/hidden/etc nodes for proper expectedPartLength
    const numberOfRects = clientRects.length;
    const numberOfLines = Math.max(1, clientRects.filter((r) => r.width > 1 && r.height > 1).length);

    if (numberOfRects < 2) {
        return [textNode];
    }

    const textNodes: Text[] = [];
    // as getClientRects() is expensive, instead of binary split recursive calls,
    // minimizing its usage by splitting into N parts at once
    const numberOfParts = Math.max(2, numberOfLines);
    const expectedPartLength = Math.floor(textNode.data.length / numberOfParts);
    let i = 0;
    while (++i < numberOfParts) {
        const secondPart = textNode.splitText(expectedPartLength);
        if (textNode.data) {
            textNodes.push(textNode);
        }
        textNode = secondPart;
    }
    if (textNode.data) {
        textNodes.push(textNode);
    }

    return textNodes.reduce(
        (res: Text[], subTextNode) => [...res, ...splitTextIntoSingleRectNodes(subTextNode, range)],
        []
    );
};

/**
 * "Divide and conquer" approach for split by lines wrap in contrast to splitTextByLineWrapsLinear()
 * @param textNode Text node to split
 * @param range pre-created Range
 * @see splitTextByLineWrapsLinear()
 */
const splitTextByLineWrapsDnc = (textNode: Text, range: Range): Text[] => {
    range.selectNodeContents(textNode);
    if (getClientRects(range).length < 2) {
        return [textNode];
    }

    // preprocess for performance reasons
    let textNodes: Text[] = splitByNewLines(textNode);

    // actual "Divide and conquer" calls
    textNodes = textNodes.reduce(
        (res: Text[], subTextNode) => [...res, ...splitTextIntoSingleRectNodes(subTextNode, range)],
        []
    );

    // postprocessing: merging single rect nodes into single line nodes
    textNodes = mergeAdjacentOneLinesNodes(textNodes, range);
    // postprocessing: between-nodes space normalization
    moveSpacesToLineEnds(textNodes);

    return textNodes;
};

/**
 * Helps to pre-split text node by new lines for further splitTextByLineWrapsDnc() w/o expensive getClientRects() call.
 * Extra useful for nodes with 'white-space: pre', where new line indeed leads to visual text wrap.
 *
 * @param textNode Text node to split
 * @see splitTextByLineWrapsDnc()
 */
const splitByNewLines = (textNode: Text): Text[] => {
    if (textNode.data.includes('\n')) {
        const textNodes = [];
        while (textNode.data.includes('\n')) {
            const idx = textNode.data.indexOf('\n');
            // extract '\n' into separate node, not included into result, but major for proper client rect calculations
            let secondPart = textNode.splitText(idx);
            secondPart = secondPart.splitText(1);
            if (textNode.data) {
                textNodes.push(textNode);
            }
            textNode = secondPart;
        }
        if (textNode.data) {
            textNodes.push(textNode);
        }
        return textNodes;
    }
    return [textNode];
};

/**
 * Merge adjacent (by x axis) text nodes
 * @param textNodes Text[] to run merge on
 * @param range pre-created Range
 */
const mergeAdjacentOneLinesNodes = (textNodes: Text[], range: Range): Text[] => {
    return textNodes.reduce((res: Text[], textNode: Text) => {
        const prevTextNode = res.length > 0 ? res[res.length - 1] : null;
        if (prevTextNode) {
            range.selectNodeContents(prevTextNode);
            const tmpRects = getClientRects(range);
            const prevClientRect = tmpRects[tmpRects.length - 1];
            range.selectNodeContents(textNode);

            const clientRect = getClientRects(range)[0];
            if (!clientRect) {
                return res;
            }

            if (
                Math.abs(prevClientRect.x + prevClientRect.width - clientRect.x) < EPS &&
                Math.abs(prevClientRect.y - clientRect.y) < EPS
            ) {
                prevTextNode.appendData(textNode.data);
                (textNode.parentNode as Node).removeChild(textNode);
            } else {
                res.push(textNode);
            }
        } else {
            res.push(textNode);
        }

        return res;
    }, []);
};

/**
 * "Normalize" spacing in adjacent per-line text nodes by moving them from line start to line end
 * @param textNodes Text[] to "normalize"
 */
const moveSpacesToLineEnds = (textNodes: Text[]): void => {
    textNodes.forEach((textNode: Text, idx: number) => {
        if (idx > 0) {
            let spacePrefix = null;
            textNode.data = textNode.data.replace(/^\s+/, (token: string) => {
                spacePrefix = token;
                return '';
            });

            if (spacePrefix) {
                textNodes[idx - 1].appendData(spacePrefix);
            }
        }
    });
};

// TODO: trivial space normalization, could be wrong in some cases; improve
const getNormalizedText = (txt: Text): string => {
    const parent = txt.parentElement as HTMLElement;
    return (txt.textContent || '').includes(parent.innerText)
        ? parent.innerText
        : (txt.textContent || '').replace(/[\t\n\r ]+/g, ' ');
};

const parseNodeTree = (context: Context, node: Node, parent: ElementContainer, root: ElementContainer) => {
    for (let childNode = node.firstChild, nextNode; childNode; childNode = nextNode) {
        nextNode = childNode.nextSibling;

        if (isTextNode(childNode) && childNode.data.trim().length > 0) {
            /*
              If node has more than 1 client rect, its bounding polygon is not always rect,
              so using getBoundingClientRect() further for drawing background leads to incorrect results.
              Workaround: split text node into single-rect text nodes with putting each one into aux ElementContainer,
              that inherits background props (color, etc) from parent node.
            */
            const range = (node.ownerDocument as Document).createRange();
            const textNodes = useTextSplitDnc
                ? splitTextByLineWrapsDnc(childNode, range)
                : splitTextByLineWrapsLinear(childNode, range);

            const styles = new CSSParsedDeclaration(context, window.getComputedStyle(node as Element, null));
            /*
              After "manual" dividing into single client rect element, reset word-break property to avoid
              redundant additional processing by LineBreaker (see breakText())
             */
            styles.wordBreak = WORD_BREAK.NORMAL;

            /*
              Aux ElementContainer will inherit background color, so parent color can be omited to avoid
              drawing "invalid" BoundingClientRect.
             */
            parent.styles.backgroundColor = 0;

            parent.elements.push(
                ...textNodes.map((n: Text) => {
                    range.selectNodeContents(n);
                    const bounds = Bounds.fromClientRect(context, range.getBoundingClientRect());
                    const auxTextContainer = new ElementContainer(context, undefined, styles, bounds);
                    auxTextContainer.textNodes.push(
                        new TextContainer(context, n, styles, [new TextBounds(getNormalizedText(n), bounds)])
                    );
                    return auxTextContainer;
                })
            );
        } else if (isElementNode(childNode)) {
            if (isSlotElement(childNode) && childNode.assignedNodes) {
                childNode.assignedNodes().forEach((childNode) => parseNodeTree(context, childNode, parent, root));
            } else {
                const container = createContainer(context, childNode);
                if (container.styles.isVisible()) {
                    if (createsRealStackingContext(childNode, container, root)) {
                        container.flags |= FLAGS.CREATES_REAL_STACKING_CONTEXT;
                    } else if (createsStackingContext(container.styles)) {
                        container.flags |= FLAGS.CREATES_STACKING_CONTEXT;
                    }

                    if (LIST_OWNERS.indexOf(childNode.tagName) !== -1) {
                        container.flags |= FLAGS.IS_LIST_OWNER;
                    }

                    parent.elements.push(container);
                    childNode.slot;
                    if (childNode.shadowRoot) {
                        parseNodeTree(context, childNode.shadowRoot, container, root);
                    } else if (
                        !isTextareaElement(childNode) &&
                        !isSVGElement(childNode) &&
                        !isSelectElement(childNode)
                    ) {
                        parseNodeTree(context, childNode, container, root);
                    }
                }
            }
        }
    }
};

const createContainer = (context: Context, element: Element): ElementContainer => {
    if (isImageElement(element)) {
        return new ImageElementContainer(context, element);
    }

    if (isCanvasElement(element)) {
        return new CanvasElementContainer(context, element);
    }

    if (isSVGElement(element)) {
        return new SVGElementContainer(context, element);
    }

    if (isLIElement(element)) {
        return new LIElementContainer(context, element);
    }

    if (isOLElement(element)) {
        return new OLElementContainer(context, element);
    }

    if (isInputElement(element)) {
        return new InputElementContainer(context, element);
    }

    if (isSelectElement(element)) {
        return new SelectElementContainer(context, element);
    }

    if (isTextareaElement(element)) {
        return new TextareaElementContainer(context, element);
    }

    if (isIFrameElement(element)) {
        return new IFrameElementContainer(context, element);
    }

    if (isAnchorElement(element)) {
        return new AnchorElementContainer(context, element);
    }

    return new ElementContainer(context, element);
};

export const parseTree = (context: Context, element: HTMLElement): ElementContainer => {
    const container = createContainer(context, element);
    container.flags |= FLAGS.CREATES_REAL_STACKING_CONTEXT;
    parseNodeTree(context, element, container, container);
    return container;
};

const createsRealStackingContext = (node: Element, container: ElementContainer, root: ElementContainer): boolean => {
    return (
        container.styles.isPositionedWithZIndex() ||
        container.styles.opacity < 1 ||
        container.styles.isTransformed() ||
        (isBodyElement(node) && root.styles.isTransparent())
    );
};

const createsStackingContext = (styles: CSSParsedDeclaration): boolean => styles.isPositioned() || styles.isFloating();

export const isTextNode = (node: Node): node is Text => node.nodeType === Node.TEXT_NODE;
export const isElementNode = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;
export const isHTMLElementNode = (node: Node): node is HTMLElement =>
    isElementNode(node) && typeof (node as HTMLElement).style !== 'undefined' && !isSVGElementNode(node);
export const isSVGElementNode = (element: Element): element is SVGElement =>
    typeof (element as SVGElement).className === 'object';
export const isLIElement = (node: Element): node is HTMLLIElement => node.tagName === 'LI';
export const isOLElement = (node: Element): node is HTMLOListElement => node.tagName === 'OL';
export const isInputElement = (node: Element): node is HTMLInputElement => node.tagName === 'INPUT';
export const isHTMLElement = (node: Element): node is HTMLHtmlElement => node.tagName === 'HTML';
export const isSVGElement = (node: Element): node is SVGSVGElement => node.tagName === 'svg';
export const isBodyElement = (node: Element): node is HTMLBodyElement => node.tagName === 'BODY';
export const isCanvasElement = (node: Element): node is HTMLCanvasElement => node.tagName === 'CANVAS';
export const isVideoElement = (node: Element): node is HTMLVideoElement => node.tagName === 'VIDEO';
export const isImageElement = (node: Element): node is HTMLImageElement => node.tagName === 'IMG';
export const isIFrameElement = (node: Element): node is HTMLIFrameElement => node.tagName === 'IFRAME';
export const isStyleElement = (node: Element): node is HTMLStyleElement => node.tagName === 'STYLE';
export const isScriptElement = (node: Element): node is HTMLScriptElement => node.tagName === 'SCRIPT';
export const isTextareaElement = (node: Element): node is HTMLTextAreaElement => node.tagName === 'TEXTAREA';
export const isSelectElement = (node: Element): node is HTMLSelectElement => node.tagName === 'SELECT';
export const isSlotElement = (node: Element): node is HTMLSlotElement => node.tagName === 'SLOT';
// https://html.spec.whatwg.org/multipage/custom-elements.html#valid-custom-element-name
export const isCustomElement = (node: Element): node is HTMLElement => node.tagName.indexOf('-') > 0;
export const isAnchorElement = (node: Element): node is HTMLAnchorElement => node.tagName === 'A';
