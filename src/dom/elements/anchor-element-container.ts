import {ElementContainer} from '../element-container';
import {Context} from '../../core/context';

export class AnchorElementContainer extends ElementContainer {
    readonly href: string;
    constructor(context: Context, element: HTMLAnchorElement) {
        super(context, element);
        this.href = element.href;
    }
}
