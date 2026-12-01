import { IGenerateOptions, ModuleNames, Modules } from '@yantrix/codegen';
import { TLanguage } from '../types/common';

export const LANGUAGES = Object.keys(Modules) as TLanguage[];

export function getLanguageLabel(language: TLanguage): string {
	return language === ModuleNames.Java ? 'java (experimental source tables only)' : language;
}

export const EVENT_BUS_ORDERS: ReadonlyArray<NonNullable<IGenerateOptions['eventBusOrder']>> = ['fifo', 'lifo'];

export const DISABLE_FLAGS = ['/* eslint-disable */', '// @ts-nocheck'];

export const EXIT_ERROR_CODE = 1;

export const EXIT_SUCCESS_CODE = 0;

export const RE_CLASS_NAME = /^[a-z]\w*$/i;
