import { addWords } from './i18n';
import { FA_ADMIN } from './i18n-admin';

// Imported first: some modules translate their labels while they load.
addWords(FA_ADMIN);
