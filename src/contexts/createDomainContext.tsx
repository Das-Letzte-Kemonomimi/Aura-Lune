import { createContext, use, useMemo, type ReactNode } from 'react';
import { useShallowMemo } from '../hooks/useShallowMemo';

type AnyFunction = (...args: never[]) => unknown;
type IsAction<V> = [Extract<V, AnyFunction>] extends [never] ? false : true;

/** The functions of a domain: setters and handlers. */
export type ActionsOf<T> = { [K in keyof T as IsAction<T[K]> extends true ? K : never]: T[K] };
/** Everything else: values, refs and nested managers. */
export type StateOf<T> = { [K in keyof T as IsAction<T[K]> extends true ? never : K]: T[K] };

function splitDomain<T extends object>(value: T): { state: StateOf<T>; actions: ActionsOf<T> } {
  const entries = Object.entries(value);
  const split = {
    state: Object.fromEntries(entries.filter(([, v]) => typeof v !== 'function')),
    actions: Object.fromEntries(entries.filter(([, v]) => typeof v === 'function')),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- `typeof` draws the same line that the two types draw
  return split as { state: StateOf<T>; actions: ActionsOf<T> };
}

/**
 * A domain of the app, shared as two contexts. Functions hardly ever change, so a component that
 * only calls them (`useActions`) is not rendered again when the values (`useDomainState`) do.
 */
export function createDomainContext<T extends object>(name: string) {
  const StateContext = createContext<StateOf<T> | null>(null);
  const ActionsContext = createContext<ActionsOf<T> | null>(null);

  function Provider({ value, children }: { value: T; children: ReactNode }) {
    const stable = useShallowMemo(value);
    const { state, actions } = useMemo(() => splitDomain(stable), [stable]);
    // A split after one value changed builds both halves anew: keep the half with equal contents.
    const stableActions = useShallowMemo(actions);
    const stableState = useShallowMemo(state);
    return (
      <ActionsContext value={stableActions}>
        <StateContext value={stableState}>{children}</StateContext>
      </ActionsContext>
    );
  }

  function useDomainState(): StateOf<T> {
    const state = use(StateContext);
    if (!state) throw new Error(`The ${name} state is only available inside AppProviders`);
    return state;
  }

  function useActions(): ActionsOf<T> {
    const actions = use(ActionsContext);
    if (!actions) throw new Error(`The ${name} actions are only available inside AppProviders`);
    return actions;
  }

  return { Provider, useDomainState, useActions };
}
