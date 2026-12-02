import { ByPassAction } from '../../../constants.js';
import { TCodegenFiles, TGetCodeOptionsMap } from '../../../types/common.js';
import { eta } from '../../eta.js';
import { ModuleNames } from '../index.js';
import { PureJavaScriptCodegen } from '../PureJavaScript/index.js';

export class PureTypeScriptCodegen extends PureJavaScriptCodegen {
	public override getFiles(options: TGetCodeOptionsMap[typeof ModuleNames.PureTypeScript]): TCodegenFiles {
		const files = super.getFiles(options);
		const { [ByPassAction]: bypassId, ...actions } = this.actionDictionary.getDictionary();
		const machineTypes = eta.render('pure-ts/declarations.eta', {
			className: options.className,
			states: this.stateDictionary.getDictionary(),
			actions,
			bypassId,
			eventNames: Object.keys(this.eventDictionary.getDictionary()),
		});
		files[`${options.className}.d.ts`] = machineTypes;

		if (options.layout !== 'standalone') {
			files[`${options.className}.runtime.d.ts`] = eta.render('pure-ts/runtime.eta', {});
		}
		return files;
	}
}
