import { useEffect } from 'react';

interface UseKeyboardHandlersProps {
    keyHandlerRef: React.MutableRefObject<(e: KeyboardEvent) => void>;
}

export function useKeyboardHandlers({
    keyHandlerRef,
}: UseKeyboardHandlersProps) {
    useEffect(() => {
        const handler = (e: KeyboardEvent) => keyHandlerRef.current(e);
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, []);
}
