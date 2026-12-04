import { describeBoardRepositoryContract } from './__test-helpers__/boardRepositoryContract';
import { createInMemoryBoardRecordStore } from './boardRepository';

describeBoardRepositoryContract('in memory', () => {
  const store = createInMemoryBoardRecordStore();
  return {
    store,
    failNextWrite: () => store.failNextWrite(),
    seedRaw: async (key, type, id, value) => store.seed(key, { type: type as never, id, value }),
  };
});
