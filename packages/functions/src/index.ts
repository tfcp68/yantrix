/**
 * @packageDocumentation
 *
 * This package defines built-in functions for the Yantrix framework, in JavaScript/TypeScript.
 * More complex functions can be built by combining and mixing these basic functions.
 *
 * See also:
 * [Functions](/syntax/140_functions.html)
 *
 * @showCategories
 * @module BuiltInFunctions
 */

import * as conditionals from './typescript/conditionals';
import * as predicates from './typescript/predicates';
import * as randomFunctions from './typescript/random';
import * as transformers from './typescript/transformers';

/**
 * @namespace
 * Functions that execute conditional logic.
 *
 * See also:
 * [Conditionals](/syntax/140_functions.html#built-ins-conditional-expressions)
 *
 */
export const Conditionals = {
	...conditionals,
};

/**
 * @namespace
 * Functions that evaluate boolean conditions.
 *
 * See also:
 * [Predicates](/syntax/150_predicates.html)
 */
export const Predicates = {
	...predicates,
};

/**
 * @namespace
 * Functions that transform data.
 *
 * See also:
 * [Transformers](/syntax/160_transformers.html)
 */
export const Transformers = {
	...transformers,
};

/**
 * @hidden
 */
export const builtInFunctions = {
	...randomFunctions,
	...conditionals,
	...predicates,
	...transformers,
};

export const internalFunctions = {
	...randomFunctions,
};

export const ReservedInternalFunctionNames: string[] = [
	'_currentEpoch',
	'_currentStateId',
	'_currentStateName',
	'_currentActionId',
	'_currentActionName',
	'_currentCycle',
	'_currentTimestamp',
	'_currentTime',
];
