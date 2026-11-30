import { createGameApplication, TGameApplication } from './runtime/createGameApplication';

import { createBrowserGameStorage } from './runtime/storage';
import { GameView } from './ui/GameView';
import './style.css';

async function boot(): Promise<void> {
	const storageChoice = createBrowserGameStorage();
	let application: TGameApplication | null = null;
	const view = new GameView({
		place: (x, y) => view.runCommand(async () => {
			application?.commands.place(x, y);
			await application?.flushCommands();
		}),
		nova: (x, y) => view.runCommand(async () => {
			application?.commands.nova(x, y);
			await application?.flushCommands();
		}),
		reset: () => view.runCommand(async () => {
			application?.commands.reset();
			await application?.flushCommands();
		}),
	});
	let unloaded = false;
	const onPageHide = (event: PageTransitionEvent): void => {
		if (event.persisted) {
			application?.persistence.requestSync();
			return;
		}
		unloaded = true;
		window.removeEventListener('pagehide', onPageHide);
		view.dispose();
		void application?.dispose();
	};
	window.addEventListener('pagehide', onPageHide);

	application = await createGameApplication({
		storage: storageChoice.storage,
		render: model => view.render(model),
		onStorageError: failure => view.reportStorageError(
			failure.error instanceof Error ? failure.error.message : String(failure.error),
		),
	});
	if (unloaded) {
		await application.dispose();
		return;
	}
	view.render(application.store.get());
	view.setRuntimeStatus(
		storageChoice.persistent ? '\u25CF Local save active' : '\u25CF Ephemeral memory save',
		storageChoice.persistent,
	);
}

void boot().catch((error: unknown) => {
	const status = document.getElementById('runtimeStatus');
	if (status) status.textContent = error instanceof Error ? error.message : String(error);
});
