import { createContext, type ReactNode, useContext } from 'react';

/** Places in the editor where the app around it can add its own controls. */
export interface EditorSlots {
  /** extra buttons in the top bar, after the gallery button */
  topBar?: ReactNode;
}

const Ctx = createContext<EditorSlots>({});

export const SlotsProvider = Ctx.Provider;
export const useSlots = (): EditorSlots => useContext(Ctx);
