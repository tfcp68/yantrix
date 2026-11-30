import {
	createDataSourceAdapter,
	NamedDataSource,
} from '@yantrix/core';

import {
	eventDictionary,
	TInfiniteConstellationsEvent,
	TInfiniteConstellationsEventMeta,
} from '../generated/InfiniteConstellations';

type TGameCommand =
	| { kind: 'place'; x: number; y: number }
	| { kind: 'nova'; x: number; y: number }
	| { kind: 'reset' };

const GameCommandSourceBase = createDataSourceAdapter<
	TInfiniteConstellationsEvent,
	TInfiniteConstellationsEventMeta,
	TGameCommand
>()(NamedDataSource<TGameCommand>);

/** The command `Source` shared by the browser UI and deterministic tests. */
export class GameCommandSource extends GameCommandSourceBase {
	#acceptingCommands = true;
	#consumedDuringTick = false;

	constructor(id = 'infinite-constellations-commands') {
		super({ id });
		this.addListener('commands', (command) => {
			this.#consumedDuringTick = true;
			switch (command.kind) {
				case 'place':
					return [{ event: eventDictionary.placeRequested, meta: { x: command.x, y: command.y } }];
				case 'nova':
					return [{ event: eventDictionary.novaRequested, meta: { x: command.x, y: command.y } }];
				case 'reset':
					return [{ event: eventDictionary.resetRequested, meta: {} }];
			}
		});
	}

	/** A tick can reach its per-`Source` limit before the command queue is empty. */
	public drain(tick: () => void): void {
		while (this.isActive()) {
			this.#consumedDuringTick = false;
			tick();
			if (!this.#consumedDuringTick) break;
		}
	}

	public stopAcceptingCommands(): void {
		this.#acceptingCommands = false;
	}

	override _addDataPacket(command: TGameCommand): void {
		if (!this.#acceptingCommands) throw new Error('The game is not accepting commands');
		super._addDataPacket(command);
	}

	public place(x: number, y: number): void {
		this._addDataPacket({ kind: 'place', x, y });
	}

	public nova(x: number, y: number): void {
		this._addDataPacket({ kind: 'nova', x, y });
	}

	public reset(): void {
		this._addDataPacket({ kind: 'reset' });
	}
}
