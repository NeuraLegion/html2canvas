import {CSSParsedDeclaration} from '../css/index';
import {TextContainer} from './text-container';
import {Bounds, parseBounds} from '../css/layout/bounds';
import {isHTMLElementNode} from './node-parser';
import {Context} from '../core/context';
import {DebuggerType, isDebugging} from '../core/debugger';

export const enum FLAGS {
    CREATES_STACKING_CONTEXT = 1 << 1,
    CREATES_REAL_STACKING_CONTEXT = 1 << 2,
    IS_LIST_OWNER = 1 << 3,
    DEBUG_RENDER = 1 << 4
}

export class ElementContainer {
    readonly className: string;
    readonly styles: CSSParsedDeclaration;
    readonly textNodes: TextContainer[] = [];
    readonly elements: ElementContainer[] = [];
    bounds: Bounds;
    flags = 0;

    constructor(
        protected readonly context: Context,
        element?: Element,
        styles?: CSSParsedDeclaration,
        bounds?: Bounds
    ) {
        if (element && isDebugging(element, DebuggerType.PARSE)) {
            debugger;
        }

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        this.styles = styles ?? new CSSParsedDeclaration(context, window.getComputedStyle(element!, null));

        if (element && isHTMLElementNode(element)) {
            if (this.styles.animationDuration.some((duration) => duration > 0)) {
                element.style.animationDuration = '0s';
            }

            if (this.styles.transform !== null) {
                // getBoundingClientRect takes transforms into account
                element.style.transform = 'none';
            }
        }

        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        this.bounds = bounds ?? parseBounds(this.context, element!);

        if (element && isDebugging(element, DebuggerType.RENDER)) {
            this.flags |= FLAGS.DEBUG_RENDER;
        }
        this.className = element ? element.className : '';
    }
}
