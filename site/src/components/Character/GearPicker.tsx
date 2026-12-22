import { useEffect, useId, useRef, type ReactNode } from 'react';

interface PickerChoice { value: string; label: string; icon?: string }

export function GearPicker({ label, value, choices, onChange, trigger, hint }: {
    label: string; value: string; choices: PickerChoice[]; onChange(value: string): void;
    trigger?: ReactNode; hint?: string;
}) {
    const ref = useRef<HTMLDetailsElement>(null);
    const summary = useRef<HTMLElement>(null);
    const id = useId();
    const current = choices.find(choice => choice.value === value)?.label;
    function close() {
        summary.current?.focus({ preventScroll: true });
        if (ref.current) ref.current.open = false;
    }

    useEffect(() => {
        const dismiss = (event: PointerEvent) => {
            if (ref.current?.open && event.target instanceof Node && !ref.current.contains(event.target))
                ref.current.open = false;
        };
        document.addEventListener('pointerdown', dismiss);
        return () => document.removeEventListener('pointerdown', dismiss);
    }, []);

    return <details ref={ref} className={trigger ? 'gear-sets' : 'gear-picker'} onBlur={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }} onKeyDown={event => {
        if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault();
            event.stopPropagation();
            close();
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            event.currentTarget.open = true;
            const options = [...event.currentTarget.querySelectorAll('button')];
            const index = options.findIndex(option => option === event.target);
            const next = index < 0 ? choices.findIndex(choice => choice.value === value)
                : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
            options[next]?.focus();
        }
    }}>
        <summary ref={summary} className={trigger ? 'character-gear-toggle' : undefined}
            aria-label={`${label}: ${current}`} aria-controls={id} title={label}>
            {trigger ?? <><span>{current}</span><i aria-hidden='true' /></>}
        </summary>
        <div id={id} className='gear-picker-options' role='group' aria-label={label}>
            {choices.map(choice => <button type='button' key={choice.value} aria-pressed={choice.value === value} onClick={() => {
                onChange(choice.value);
                close();
            }}>
                {choice.icon && <img src={choice.icon} alt='' />}
                {choice.label}
            </button>)}
            {hint && <small>{hint}</small>}
        </div>
    </details>;
}
