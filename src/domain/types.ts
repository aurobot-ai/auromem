export type Visibility = 'private' | 'scope' | 'tenant';
export type MemoryKind = 'fact' | 'decision' | 'lesson' | 'procedure';
export type LawStatus = 'proposed' | 'ratified' | 'retired';

/** Who is calling. Every read and write is filtered by tenant, grants and author. */
export interface Caller {
  tenant: string;
  user: string;
  grants: string[];
}

export interface Memory {
  id: string;
  scope: string;
  kind: MemoryKind;
  gist: string;
  subjects: string[];
  visibility: Visibility;
  author: string | null;
  salience: number;
  validFrom: string;
  validTo: string | null;
  supersededBy: string | null;
  sourceEpisodes: string[];
  createdAt: string;
}

export interface Hit extends Memory {
  layer: 'memory' | 'law';
  score: number;
  matchedBy: ('lexical' | 'semantic')[];
}

export interface Law {
  id: string;
  scope: string;
  statement: string;
  status: LawStatus;
  evidence: string[];
  proposedBy: string | null;
  ratifiedBy: string | null;
  createdAt: string;
}
