/**
 * A made-up company that rents coffee machines to offices. Everything here is invented.
 * Teams write in English or Spanish, as they would, and ask in either.
 *
 * To add a case, add the memory and a question about it. Good cases are the ones auromem fails.
 */
import type { MemoryKind, Visibility } from '../../src/domain/types.js';

export const PEOPLE: Record<string, string[]> = {
  sara: ['sales'],
  mario: ['marketing'],
  dana: ['eng', 'product'],
  hugo: ['hr'],
  fran: ['finance'],
  sol: ['support'],
  /** Outside agency: one campaign and nothing else. */
  agency: ['marketing/launch'],
  boss: ['*'],
};

export interface Entry {
  key: string;
  by: string;
  scope: string;
  text: string;
  visibility?: Visibility;
  kind?: MemoryKind;
  /** The memory it makes outdated. */
  replaces?: string;
}

const all: Visibility = 'tenant';
const mine: Visibility = 'private';

export const MEMORIES: Entry[] = [
  // sales
  { key: 'objection-noise', by: 'sara', scope: 'sales', visibility: all, kind: 'lesson', text: 'The objection we hear most is that the machines are too loud for open-plan offices' },
  { key: 'objection-contract', by: 'sara', scope: 'sales', visibility: all, kind: 'lesson', text: 'Small offices reject the 24-month commitment more often than the monthly price' },
  { key: 'discount-10', by: 'sara', scope: 'sales', text: 'Sales reps can offer up to 10% discount without asking anyone' },
  { key: 'discount-5', by: 'sara', scope: 'sales', text: 'Sales reps can offer up to 5% discount without asking anyone', replaces: 'discount-10' },
  { key: 'demo-order', by: 'sara', scope: 'sales', kind: 'procedure', text: 'En la demo se sirve primero el café y después se habla del precio' },
  { key: 'lost-hospital', by: 'sara', scope: 'sales/public', kind: 'lesson', text: 'We lost the hospital tender because we could not prove the machines survive daily disinfection' },
  { key: 'tender-iso', by: 'sara', scope: 'sales/public', text: 'Public tenders above 40,000 euros require the ISO 14001 certificate' },
  { key: 'crm-stage', by: 'sara', scope: 'sales', kind: 'procedure', text: 'A deal moves to Negotiation only when the customer has named a start date' },
  { key: 'sara-leaving', by: 'sara', scope: 'sales', visibility: mine, text: 'I am considering moving to the Lisbon office next year' },
  { key: 'sales-target', by: 'sara', scope: 'sales', text: 'The sales target for the first quarter is 120 new offices' },
  { key: 'reseller-north', by: 'sara', scope: 'sales', text: 'En el norte vendemos a través de un distribuidor que se queda el 18% de cada contrato' },
  { key: 'follow-up', by: 'sara', scope: 'sales', kind: 'lesson', text: 'Calling back within two days of the demo doubles the chance of closing' },
  // marketing
  { key: 'tone', by: 'mario', scope: 'marketing', kind: 'decision', text: 'Our ads never mention competitors by name, because the last time we got a legal letter' },
  { key: 'best-channel', by: 'mario', scope: 'marketing', visibility: all, text: 'LinkedIn brings fewer leads than Instagram but they close three times more often' },
  { key: 'launch-date-1', by: 'mario', scope: 'marketing/launch', text: 'The Brisa machine is announced on 3 March' },
  { key: 'launch-date-2', by: 'mario', scope: 'marketing/launch', text: 'The Brisa machine is announced on 24 March', replaces: 'launch-date-1' },
  { key: 'launch-claim', by: 'mario', scope: 'marketing/launch', kind: 'decision', text: 'El mensaje del lanzamiento de Brisa es el silencio: «el café que no se oye»' },
  { key: 'launch-budget', by: 'mario', scope: 'marketing/launch', text: 'The launch campaign has a budget of 30,000 euros, half of it for video' },
  { key: 'agency-review', by: 'mario', scope: 'marketing', text: 'We will replace the agency after the launch because it misses deadlines' },
  { key: 'newsletter', by: 'mario', scope: 'marketing', text: 'El boletín sale los martes, que es cuando más se abre' },
  { key: 'photo-rule', by: 'mario', scope: 'marketing', kind: 'decision', text: 'Photos show real customers in their office, never stock images' },
  { key: 'webinar', by: 'mario', scope: 'marketing', kind: 'lesson', text: 'Webinars were discarded: 200 sign-ups, 14 attendees and no sales' },
  // product
  { key: 'brisa-noise', by: 'dana', scope: 'product', visibility: all, text: 'Brisa grinds at 48 decibels, half as loud as the previous model' },
  { key: 'brisa-tank', by: 'dana', scope: 'product', text: 'The Brisa water tank holds 4 litres, enough for 30 coffees' },
  { key: 'milk-no', by: 'dana', scope: 'product', kind: 'decision', text: 'Brisa has no fresh milk system, because cleaning it was the first cause of breakdowns' },
  { key: 'app-usage', by: 'dana', scope: 'product', text: 'Only 9% of office managers open the mobile app after the first week' },
  { key: 'roadmap-pay', by: 'dana', scope: 'product', text: 'Payment by card on the machine is planned for the autumn' },
  // engineering
  { key: 'queue-redis', by: 'dana', scope: 'eng/api', kind: 'decision', text: 'The telemetry queue runs on Redis' },
  { key: 'queue-pg', by: 'dana', scope: 'eng/api', kind: 'decision', text: 'The telemetry queue runs on Postgres, one service less to operate', replaces: 'queue-redis' },
  { key: 'err-e417', by: 'dana', scope: 'eng/firmware', kind: 'lesson', text: 'Error E-417 means the grinder motor overheated; it clears after ten minutes unplugged' },
  { key: 'err-e471', by: 'dana', scope: 'eng/firmware', kind: 'lesson', text: 'Error E-471 means the water filter is missing or badly seated' },
  { key: 'fw-rollout', by: 'dana', scope: 'eng/firmware', kind: 'procedure', text: 'Firmware goes first to 5% of the machines and waits 48 hours before the rest' },
  { key: 'deploy-friday', by: 'dana', scope: 'eng', kind: 'decision', text: 'No se despliega en viernes desde que una versión dejó sin café a 300 oficinas un fin de semana' },
  { key: 'api-limit', by: 'dana', scope: 'eng/api', text: 'The public API accepts 100 requests per minute per key' },
  { key: 'api-limit-2', by: 'dana', scope: 'eng/api', text: 'The public API accepts 600 requests per minute per key', replaces: 'api-limit' },
  { key: 'cert-rotation', by: 'dana', scope: 'eng', kind: 'procedure', text: 'Machine certificates are renewed every 90 days; an expired one leaves the machine offline' },
  { key: 'dana-idea', by: 'dana', scope: 'eng', visibility: mine, text: 'I want to propose rewriting the scheduler, but not before the launch' },
  // support
  { key: 'visit-sla', by: 'sol', scope: 'support', visibility: all, text: 'A technician visits within 48 hours of the call' },
  { key: 'visit-sla-2', by: 'sol', scope: 'support', visibility: all, text: 'A technician visits within 24 hours of the call', replaces: 'visit-sla' },
  { key: 'descale', by: 'sol', scope: 'support', kind: 'lesson', text: 'Ocho de cada diez averías se evitan descalcificando la máquina cada tres meses' },
  { key: 'refund', by: 'sol', scope: 'support', kind: 'procedure', text: 'A machine that fails three times in a month is replaced, not repaired' },
  { key: 'phone-hours', by: 'sol', scope: 'support', text: 'El teléfono de soporte atiende de 8 a 18, de lunes a viernes' },
  { key: 'spare-parts', by: 'sol', scope: 'support', text: 'Spare grinders come from the Porto warehouse and take four days' },
  // finance
  { key: 'invoice-day', by: 'fran', scope: 'finance', visibility: all, text: 'Las facturas a clientes salen el día 1 de cada mes' },
  { key: 'invoice-day-2', by: 'fran', scope: 'finance', visibility: all, text: 'Las facturas a clientes salen el día 5 de cada mes', replaces: 'invoice-day' },
  { key: 'margin', by: 'fran', scope: 'finance', text: 'Each rented machine starts making money in month 14' },
  { key: 'runway', by: 'fran', scope: 'finance', text: 'We have cash for eleven months at the current rate' },
  { key: 'expenses', by: 'fran', scope: 'finance', visibility: all, kind: 'procedure', text: 'Expenses are paid back only with a receipt sent before the 25th' },
  { key: 'late-payers', by: 'fran', scope: 'finance', kind: 'procedure', text: 'A customer with two unpaid invoices gets no new machines until they pay' },
  { key: 'travel', by: 'fran', scope: 'finance', visibility: all, text: 'Hotels are covered up to 110 euros a night' },
  // hr
  { key: 'layoffs', by: 'hugo', scope: 'hr', text: 'Two positions in the warehouse will be cut in June' },
  { key: 'salary-band', by: 'hugo', scope: 'hr', text: 'The salary band of a senior engineer goes from 48,000 to 62,000 euros' },
  { key: 'holidays', by: 'hugo', scope: 'hr', visibility: all, text: 'Everyone has 25 days of holiday and can carry 5 into the next year' },
  { key: 'remote', by: 'hugo', scope: 'hr', visibility: all, kind: 'decision', text: 'Se puede trabajar desde casa tres días por semana; los jueves vamos todos a la oficina' },
  { key: 'onboarding', by: 'hugo', scope: 'hr', visibility: all, kind: 'procedure', text: 'New hires spend their first week answering support calls' },
  { key: 'hugo-note', by: 'hugo', scope: 'hr', visibility: mine, text: 'The conflict between the two warehouse shifts is about overtime' },
];

export type Skill = 'paraphrase' | 'exact name' | 'changed fact' | 'past' | 'across teams' | 'several facts' | 'other language';

export interface Question {
  by: string;
  ask: string;
  /** Every one of these has to be in the first five. */
  want: string[];
  skill: Skill;
  /** Ask as of the moment just before this memory was written. */
  before?: string;
}

export const QUESTIONS: Question[] = [
  { by: 'sara', skill: 'paraphrase', ask: 'when do I register that a prospect is negotiating?', want: ['crm-stage'] },
  { by: 'sara', skill: 'paraphrase', ask: 'how soon should I phone someone after showing them the product?', want: ['follow-up'] },
  { by: 'mario', skill: 'paraphrase', ask: 'can we compare ourselves with other brands in a campaign?', want: ['tone'] },
  { by: 'mario', skill: 'paraphrase', ask: 'is it worth doing online events?', want: ['webinar'] },
  { by: 'dana', skill: 'paraphrase', ask: 'why did a machine stop connecting to the server?', want: ['cert-rotation'] },
  { by: 'dana', skill: 'paraphrase', ask: 'can it make a cappuccino?', want: ['milk-no'] },
  { by: 'sol', skill: 'paraphrase', ask: 'the same unit keeps breaking down, what do I do?', want: ['refund'] },
  { by: 'fran', skill: 'paraphrase', ask: 'how long until we run out of money?', want: ['runway'] },
  { by: 'fran', skill: 'paraphrase', ask: 'when does a rental become profitable?', want: ['margin'] },
  { by: 'hugo', skill: 'paraphrase', ask: 'how much does an experienced developer earn?', want: ['salary-band'] },

  { by: 'dana', skill: 'exact name', ask: 'what is E-417?', want: ['err-e417'] },
  { by: 'dana', skill: 'exact name', ask: 'machine shows E-471', want: ['err-e471'] },
  { by: 'sara', skill: 'exact name', ask: 'do we need ISO 14001?', want: ['tender-iso'] },
  { by: 'dana', skill: 'exact name', ask: 'Brisa litres', want: ['brisa-tank'] },
  { by: 'sol', skill: 'exact name', ask: 'Porto', want: ['spare-parts'] },

  { by: 'sara', skill: 'changed fact', ask: 'what discount can I give on my own?', want: ['discount-5'] },
  { by: 'mario', skill: 'changed fact', ask: 'when is Brisa announced?', want: ['launch-date-2'] },
  { by: 'dana', skill: 'changed fact', ask: 'what do we use for the telemetry queue?', want: ['queue-pg'] },
  { by: 'dana', skill: 'changed fact', ask: 'API rate limit', want: ['api-limit-2'] },
  { by: 'sol', skill: 'changed fact', ask: 'how fast do we send a technician?', want: ['visit-sla-2'] },
  { by: 'fran', skill: 'changed fact', ask: '¿qué día se factura?', want: ['invoice-day-2'] },

  { by: 'sara', skill: 'past', ask: 'what discount can I give on my own?', want: ['discount-10'], before: 'discount-5' },
  { by: 'mario', skill: 'past', ask: 'when is Brisa announced?', want: ['launch-date-1'], before: 'launch-date-2' },
  { by: 'dana', skill: 'past', ask: 'what do we use for the telemetry queue?', want: ['queue-redis'], before: 'queue-pg' },
  { by: 'fran', skill: 'past', ask: '¿qué día se factura?', want: ['invoice-day'], before: 'invoice-day-2' },

  { by: 'mario', skill: 'across teams', ask: 'why do customers say no to us?', want: ['objection-noise'] },
  { by: 'mario', skill: 'across teams', ask: 'how quiet is the new machine?', want: ['brisa-noise'] },
  { by: 'sara', skill: 'across teams', ask: 'where do the leads that buy come from?', want: ['best-channel'] },
  { by: 'sara', skill: 'across teams', ask: 'how long will a customer wait for a repair?', want: ['visit-sla-2'] },
  { by: 'dana', skill: 'across teams', ask: 'how do I get my train ticket reimbursed?', want: ['expenses'] },
  { by: 'agency', skill: 'across teams', ask: 'what do customers complain about?', want: ['objection-noise'] },
  { by: 'sol', skill: 'across teams', ask: 'how many days off do I have left to use?', want: ['holidays'] },

  { by: 'mario', skill: 'several facts', ask: 'what do we know about noise, to write the launch message?', want: ['objection-noise', 'brisa-noise', 'launch-claim'] },
  { by: 'agency', skill: 'several facts', ask: 'date, message and budget of the Brisa launch', want: ['launch-date-2', 'launch-claim', 'launch-budget'] },
  { by: 'sara', skill: 'several facts', ask: 'why do we lose deals?', want: ['objection-noise', 'objection-contract', 'lost-hospital'] },
  { by: 'dana', skill: 'several facts', ask: 'rules before releasing a new version', want: ['deploy-friday', 'fw-rollout'] },
  { by: 'boss', skill: 'several facts', ask: 'what decisions depend on a customer not paying or failing machines?', want: ['late-payers', 'refund'] },
  { by: 'hugo', skill: 'several facts', ask: 'what do I tell a new employee about holidays, remote work and the first week?', want: ['holidays', 'remote', 'onboarding'] },

  { by: 'sara', skill: 'other language', ask: '¿cuál es la objeción más habitual?', want: ['objection-noise'] },
  { by: 'sara', skill: 'other language', ask: 'how much does the distributor in the north keep?', want: ['reseller-north'] },
  { by: 'sara', skill: 'other language', ask: 'should I talk about price at the start of the demo?', want: ['demo-order'] },
  { by: 'dana', skill: 'other language', ask: 'can I deploy today? it is Friday', want: ['deploy-friday'] },
  { by: 'sol', skill: 'other language', ask: 'how do we prevent most breakdowns?', want: ['descale'] },
  { by: 'mario', skill: 'other language', ask: '¿usamos fotos de banco de imágenes?', want: ['photo-rule'] },
  { by: 'dana', skill: 'other language', ask: 'which days can I work from home?', want: ['remote'] },
  { by: 'fran', skill: 'other language', ask: '¿cuánto puedo gastar en un hotel?', want: ['travel'] },
];
