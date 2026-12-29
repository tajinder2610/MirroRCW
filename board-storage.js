export class BoardDeletedError extends Error {
  constructor() {
    super('Board no longer exists');
    this.status = 404;
  }
}

export function boardStorage(client, db) {
  const col = name => db.collection(name);
  const transaction = fn => client.withSession(session => session.withTransaction(() => fn(session)));
  const boardWrite = (id, fn) => transaction(async session => {
    const result = await col('boards').updateOne({ _id: id }, { $inc: { writeFence: 1 } }, { session });
    if (!result.matchedCount) throw new BoardDeletedError();
    return fn(session);
  });
  const removeBoardData = async (ids, session) => {
    if (!ids.length) return;
    await col('updates').deleteMany({ doc: { $in: ids } }, { session });
    await col('snapshots').deleteMany({ _id: { $in: ids } }, { session });
    for (const name of ['versions', 'comments', 'jobs']) {
      await col(name).deleteMany({ board: { $in: ids } }, { session });
    }
    await col('boards').deleteMany({ _id: { $in: ids } }, { session });
  };
  return { transaction, boardWrite, removeBoardData };
}
