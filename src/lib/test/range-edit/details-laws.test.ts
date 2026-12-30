// @vitest-environment jsdom
// The range-edit laws over a details block whose summary is missing, beside its tag, or under blank
// lines, drawn apart from the main draw: 40 in the commit gate, 200 with `RANGE_EDIT_FULL=1`.
// The paste laws are left to the named rows: over a details block in any spelling they count the
// blank line above its closing tag another way than the paste does.
// Miss-analysis: every law document spelled a summary on the line under its tag.

import { arbSummarySpellingDoc } from '../invariants/arbitraries/plugin-syntax';
import { freshOrFixedSeed } from '../invariants/arbitraries/property-seed';
import { lawInputs } from './inputs';
import { describeLaws } from './law-suite';

const DOCUMENTS = process.env.RANGE_EDIT_FULL === '1' ? 200 : 40;
const SEED = freshOrFixedSeed(20261230);

const PASTE_LAWS = ['L5', 'L9', 'L11', 'L12'];

describeLaws(
	'the range-edit laws over details spellings',
	DOCUMENTS,
	(grammar) => lawInputs(DOCUMENTS, SEED, grammar, arbSummarySpellingDoc),
	PASTE_LAWS
);
