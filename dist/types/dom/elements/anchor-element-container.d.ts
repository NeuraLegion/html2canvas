import { ElementContainer } from '../element-container';
import { Context } from '../../core/context';
export declare class AnchorElementContainer extends ElementContainer {
    readonly href: string;
    constructor(context: Context, element: HTMLAnchorElement);
}
