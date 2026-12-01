import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAutomataFiles, generateAutomataFromStateDiagram, ModuleNames, Modules } from '@yantrix/codegen';
import { createStateDiagram, parseStateDiagram } from '@yantrix/mermaid-parser';
import { describe, expect, it, vi } from 'vitest';
import { generateAndSave } from './fixtures/utils.js';

const input = `stateDiagram-v2
            [*] --> INIT: RESET
            INIT --> INTRO: RUN
            INTRO --> MAIN_MENU: TO_MENU
            MAIN_MENU --> [*]: EXIT
            MAIN_MENU --> MAIN_MENU: MENU_HOVER
            MAIN_MENU --> GAME_LOBBY: CREATE_GAME
            MAIN_MENU --> GAME_LOBBY: JOIN_GAME
            GAME_LOBBY --> [*]: EXIT
            GAME_LOBBY --> MAIN_MENU: TO_MENU
            GAME_LOBBY --> GAME_STARTING: START_GAME
            GAME_STARTING --> IN_GAME: BEGIN_GAME
            IN_GAME --> [*]: EXIT
            IN_GAME --> SCORE_SCREEN: END_GAME
            IN_GAME --> MAIN_MENU: TO_MENU
            SCORE_SCREEN --> MAIN_MENU: TO_MENU
            SCORE_SCREEN --> [*]: EXIT`;

const dirname = path.dirname(fileURLToPath(import.meta.url));
const getGeneratedFixturePath = (name: string) => path.resolve(dirname, 'fixtures/generated', name);

describe('codegen output', () => {
	it.each([ModuleNames.JavaScript, ModuleNames.TypeScript])('regenerates byte-identical %s classes', async (outLang) => {
		const diagram = await createStateDiagram(await parseStateDiagram(input));
		const options = { outLang, className: 'GamePhaseAutomata' };
		const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
		try {
			const first = await generateAutomataFromStateDiagram(diagram, options);
			clock.mockReturnValue(2000);
			expect(await generateAutomataFromStateDiagram(diagram, options)).toBe(first);
		} finally {
			clock.mockRestore();
		}
	});

	it('preserves Java source with beautify enabled in both APIs', async () => {
		const diagram = await createStateDiagram(await parseStateDiagram('stateDiagram-v2\n[*] --> Ready'));
		const options = { outLang: ModuleNames.Java, className: 'Ready', beautify: true };
		// Babel can parse and reformat this Java declaration, so its silent fallback cannot mask a regression.
		const source = 'class Ready{}';
		const generator = vi.spyOn(Modules.java.prototype, 'getCode').mockReturnValue(source);
		try {
			expect(await generateAutomataFromStateDiagram(diagram, options)).toBe(source);
			expect(await generateAutomataFiles(diagram, options)).toEqual({ 'Ready.java': source });
		} finally {
			generator.mockRestore();
		}
	});

	describe('gamePhaseAutomata', async () => {
		await generateAndSave({ input, automataName: 'GamePhaseAutomata', lang: ModuleNames.JavaScript }, 'GamePhaseAutomata');
		const { GamePhaseAutomata, actionsDictionary, statesDictionary } = await import(
			getGeneratedFixturePath('GamePhaseAutomata_generated.js')
		);

		const automata = new GamePhaseAutomata();

		const payload = {};
		const toInit = [{ action: actionsDictionary.RESET, payload }];
		const toIntro = [...toInit, { action: actionsDictionary.RUN, payload }];
		const toMenu = [...toIntro, { action: actionsDictionary.TO_MENU, payload }];
		const toGameLobby = [...toMenu, { action: actionsDictionary.JOIN_GAME, payload }];
		const toInGame = [
			...toGameLobby,
			{ action: actionsDictionary.START_GAME, payload },
			{ action: actionsDictionary.BEGIN_GAME, payload },
		];
		const toScoreScreen = [...toInGame, { action: actionsDictionary.END_GAME, payload }];
		const cases = [
			[toInit, statesDictionary.INIT],
			[toIntro, statesDictionary.INTRO],
			[toMenu, statesDictionary.MAIN_MENU],
			[toGameLobby, statesDictionary.GAME_LOBBY],
			[toInGame, statesDictionary.IN_GAME],
			[toScoreScreen, statesDictionary.SCORE_SCREEN],
			[toScoreScreen, statesDictionary.SCORE_SCREEN],
		];

		it('initial state', () => {
			expect(automata.state).toBe(statesDictionary['~~~START~~~']);
		});
		it('the context and state do not change with the wrong action.', () => {
			const prevState = automata.state;
			automata.dispatch({
				action: actionsDictionary.MENU_HOVER,
				payload: { players: 3 },
			});

			expect(automata.state).toBe(prevState);
			expect(automata.context).toStrictEqual({});
		});
		it('uses the class name as its id', () => {
			expect(GamePhaseAutomata.id).toBe('GamePhaseAutomata');
		});
		it('automata must have actions', () => {
			expect(GamePhaseAutomata.actions).toBeDefined();
		});
		it('automata must have states', () => {
			expect(GamePhaseAutomata.states).toBeDefined();
		});
		it('automata.getState must return numeric state', () => {
			expect(GamePhaseAutomata.getState(GamePhaseAutomata.states.INIT)).toEqual(statesDictionary.INIT);
		});
		it.each(cases)('%j -- > %j', (a: any, b) => {
			automata.setActionQueue([...a]);
			automata.consumeAction(a.length);

			expect(automata.state).toBe(b);
		});
	});
});
