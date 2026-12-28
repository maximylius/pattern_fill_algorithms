import type { ReactNode } from 'react';
import '../../../styles/chrome3d.css';

/** The 3D editor's frame: the 3D view fills the whole area and a header, a footer and a toolbar lie over its edges (mitered where they meet, like the 2D editor's glass
 *  frame), blurring the view behind them. No glass effect, only blur: see `styles/chrome3d.css`. The floating panels are rendered by the caller inside `children`'s
 *  sibling `panels` slot, so they sit in the same `.chrome3d` scope the stylesheet re-skins them in. */
export function Chrome3D({ header, footer, toolbar, panels, children }: { header: ReactNode; footer: ReactNode; toolbar: ReactNode; panels: ReactNode; children: ReactNode }) {
    return (
        <div className="chrome3d" data-testid="chrome3d">
            <div className="chrome3d-view">{children}</div>
            <div className="chrome3d-shadow chrome3d-toolbar-shadow"><div className="chrome3d-bar chrome3d-toolbar" data-testid="chrome3d-toolbar"><div className="chrome3d-content chrome3d-content--toolbar">{toolbar}</div></div></div>
            <div className="chrome3d-shadow chrome3d-header-shadow"><div className="chrome3d-bar chrome3d-header" data-testid="chrome3d-header"><div className="chrome3d-content chrome3d-content--header">{header}</div></div></div>
            <div className="chrome3d-shadow chrome3d-footer-shadow"><div className="chrome3d-bar chrome3d-footer" data-testid="chrome3d-footer"><div className="chrome3d-content chrome3d-content--footer">{footer}</div></div></div>
            {panels}
        </div>
    );
}

export const ChromeSpacer = () => <div className="chrome3d-spacer" />;
export const ChromeSep = () => <div className="chrome3d-sep" role="separator" />;
