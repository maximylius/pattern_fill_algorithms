import * as RadixDropdown from '@radix-ui/react-dropdown-menu';
import type { ReactElement, ReactNode } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): replaces `react-bootstrap`'s `NavDropdown`/custom
 *  dropdown usage. Radix supplies the genuinely-nontrivial behavior (keyboard nav, correct
 *  focus-return on close, collision-aware positioning), `ui.css` supplies the look. `asChild` on
 *  `Trigger` means zero extra DOM wrapper around the trigger element, matching how a plain button
 *  was used as the toggle before. */
export interface DropdownMenuProps {
    trigger: ReactElement;
    children: ReactNode;
    align?: 'start' | 'center' | 'end';
}

export function DropdownMenu({ trigger, children, align = 'start' }: DropdownMenuProps) {
    return (
        <RadixDropdown.Root>
            <RadixDropdown.Trigger asChild>{trigger}</RadixDropdown.Trigger>
            <RadixDropdown.Portal>
                <RadixDropdown.Content className="ui-dropdown-content" align={align} sideOffset={4} collisionPadding={8}>
                    {children}
                </RadixDropdown.Content>
            </RadixDropdown.Portal>
        </RadixDropdown.Root>
    );
}

export interface DropdownMenuItemProps {
    onSelect?: () => void;
    disabled?: boolean;
    children: ReactNode;
}

export function DropdownMenuItem({ onSelect, disabled, children }: DropdownMenuItemProps) {
    return (
        <RadixDropdown.Item className="ui-dropdown-item" onSelect={onSelect} disabled={disabled}>
            {children}
        </RadixDropdown.Item>
    );
}

export const DropdownMenuSeparator = () => <RadixDropdown.Separator className="ui-dropdown-separator" />;

export default DropdownMenu;
