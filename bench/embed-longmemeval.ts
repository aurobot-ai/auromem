/** Precomputes the benchmark's embeddings: pnpm tsx bench/embed-longmemeval.ts [model…] */
import { LOCAL_MODELS } from '../src/adapters/localEmbedder.js';
import { embeddings, loadQuestions } from './lib/longmemeval.js';

const questions = await loadQuestions();
const models = process.argv.slice(2);
for (const model of models.length ? models : Object.keys(LOCAL_MODELS)) await embeddings(model, questions);
