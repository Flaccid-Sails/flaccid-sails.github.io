import { EventEmitter } from '@src/utils/event-emitter';
import { CSSProperties, PropsWithChildren, ReactNode, useRef } from 'react';

interface Props extends PropsWithChildren {
    side: 'LEFT' | 'RIGHT' | 'DOWN' | 'UP';
    hoverWithin?: boolean;
    focusWithin?: boolean;
    content: () => ReactNode;
    className?: string;
    style?: CSSProperties;
}

export function HoverElement({ content, side, hoverWithin, focusWithin, children, className, style }: Props): ReactNode {
    const pointer = useRef(false);
    const keyboard = useRef(false);
    const hover = (element: HTMLDivElement): void => {
        EventEmitter.emit('HOVER_ELEMENT', element.getBoundingClientRect(), side, content,
            pointer.current || keyboard.current, hoverWithin ?? false);
    };

    return (
        <div style={style}
            className={className}
            onMouseEnter={e => {
                pointer.current = true;
                if (!hoverWithin) keyboard.current = false;
                hover(e.currentTarget);
            }}
            onMouseLeave={e => { pointer.current = false; hover(e.currentTarget); }}
            onFocus={focusWithin ? e => {
                if (!e.target.matches(':focus-visible')) return;
                keyboard.current = true;
                hover(e.currentTarget);
            } : undefined}
            onBlur={focusWithin ? e => {
                if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) return;
                keyboard.current = false;
                hover(e.currentTarget);
            } : undefined}
        >
            {children}
        </div>
    )
}
