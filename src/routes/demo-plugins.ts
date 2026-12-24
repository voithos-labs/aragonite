import { admonitions } from '@voithos-labs/aragonite-admonitions';
import { carousel } from '@voithos-labs/aragonite-carousel';
import { highlight } from '@voithos-labs/aragonite-highlight';
import { highlightJs } from '@voithos-labs/aragonite-highlight/renderer';
import { details } from '@voithos-labs/aragonite-details';
import { toc } from '@voithos-labs/aragonite-toc';
import { footnotes } from '@voithos-labs/aragonite-footnotes';
import { emoji } from '@voithos-labs/aragonite-emoji';
import { highlightOccurrences } from '@voithos-labs/aragonite-highlight-occurrences';
import { latex } from '@voithos-labs/aragonite-latex';
import { katexRenderer } from '@voithos-labs/aragonite-latex/renderer';
import { mermaid } from '@voithos-labs/aragonite-mermaid';
import { parrot } from '@voithos-labs/aragonite-parrot';
import { mermaidRenderer } from '@voithos-labs/aragonite-mermaid/renderer';
import { slashCommands } from '@voithos-labs/aragonite-slash-commands';
import {
	englishDictionary,
	localStorageWords,
	spellcheck,
	type Dictionary
} from '@voithos-labs/aragonite-spellcheck';
import { tagMarks } from '../../examples/showcase/tag-marks';

// The bundled plugins as the demo routes list them: one export each, for a route that wants a few,
// and `DEMO_PLUGINS` for the whole tour.
export const DEMO_ADMONITIONS = admonitions;
export const DEMO_CAROUSEL = carousel;
export const DEMO_DETAILS = details;
export const DEMO_TOC = toc;
export const DEMO_FOOTNOTES = footnotes;
export const DEMO_EMOJI = emoji;
export const DEMO_HIGHLIGHT_OCCURRENCES = highlightOccurrences;
export const DEMO_LATEX = latex({ renderer: katexRenderer });
export const DEMO_MERMAID = mermaid({ renderer: mermaidRenderer });
export const DEMO_HIGHLIGHT = highlight({ renderer: highlightJs() });
export const DEMO_PARROT = parrot;
// Opt-in for a consumer; the showcase opts in, so `/` lists the blocks there.
export const DEMO_SLASH_COMMANDS = slashCommands;

/** Real words in the showcase document that the English word list lacks, so the tour paints no wave. */
const SHOWCASE_WORDS = [
	'alia',
	'aragonite',
	'birb',
	'Cavafy',
	'grammes',
	'Hmmm',
	'Ithaka',
	'Ithakas',
	'Laistrygonians',
	'Lomont',
	"Lomont's",
	'Maxwellian',
	'Raphson',
	'roadmap'
];
const savedWords = localStorageWords('aragonite-showcase:spelling');
// One dictionary for the page's life, so an editor remounted by a settings switch keeps the
// visitor's words.
const visitorDictionary = englishDictionary({
	...savedWords,
	words: [...savedWords.words, ...SHOWCASE_WORDS]
});
const showcaseWords = new Set(SHOWCASE_WORDS.map((word) => word.toLowerCase()));
/** The showcase's dictionary: the visitor's saved words, and the page's own, which no visitor added. */
export const SHOWCASE_DICTIONARY: Dictionary = {
	...visitorDictionary,
	added: (word) => !showcaseWords.has(word.toLowerCase()) && !!visitorDictionary.added?.(word)
};
export const DEMO_SPELLCHECK = spellcheck({ dictionary: SHOWCASE_DICTIONARY });
// Tags as mark decorations over plain text, so a tag keeps every text gesture. Kept out of
// `DEMO_PLUGINS`, the tour of the bundled plugins; the showcase installs it on its own.
export const DEMO_TAGS = tagMarks;

export const DEMO_PLUGINS = [
	DEMO_ADMONITIONS,
	DEMO_CAROUSEL,
	DEMO_DETAILS,
	DEMO_TOC,
	DEMO_FOOTNOTES,
	DEMO_EMOJI,
	DEMO_HIGHLIGHT_OCCURRENCES,
	DEMO_LATEX,
	DEMO_MERMAID,
	DEMO_PARROT,
	DEMO_SLASH_COMMANDS,
	DEMO_SPELLCHECK,
	DEMO_HIGHLIGHT
];
