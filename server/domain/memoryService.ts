import { DEFAULT_MEMORIES } from '../../src/data/travelCatalog';
import type { MemoryAtom } from '../../src/types/routify';
import type { MemoryRepository } from '../db/memories';

export function defaultMemoriesForUser(userId: string): MemoryAtom[] {
  return DEFAULT_MEMORIES.map((memory) => ({ ...memory, user_id: userId }));
}

export function resetMemories(
  repository: MemoryRepository,
  userId: string
): MemoryAtom[] {
  repository.replaceAll(userId, defaultMemoriesForUser(userId));
  return repository.list(userId);
}
