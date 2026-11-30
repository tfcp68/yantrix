import { renderHook } from '@testing-library/react';
import { GenericAutomata } from '@yantrix/core';
import { expect, expectTypeOf, it } from 'vitest';
import { useFSM, useFSMWithSelector } from '../src';

it('retains the instance event contract in hooks and selectors', () => {
	const finite = new GenericAutomata<1, { 1: { value: string } }>();
	const empty = new GenericAutomata<never>();
	const finiteHook = renderHook(() => useFSMWithSelector(finite, { selector: machine => machine }));
	const emptyHook = renderHook(() => useFSM(empty));

	expectTypeOf(finiteHook.result.current.selection).toEqualTypeOf<typeof finite>();
	expectTypeOf(finiteHook.result.current.getInstanceAutomata().Automata).toEqualTypeOf<typeof finite>();
	expectTypeOf(emptyHook.result.current.getInstanceAutomata().Automata).toEqualTypeOf<typeof empty>();
	expect(finiteHook.result.current.selection).toBe(finite);
	expect(emptyHook.result.current.getInstanceAutomata().Automata).toBe(empty);
});
