// 0008 misspelled attemptType for these values, so they were never moved to style.
const swappedTickStyleRs = db.ticks.updateMany(
  { attemptType: { $in: ['Follow', 'Solo', 'Aid', 'Boulder'] } },
  [
    { $set: { style: '$attemptType' } },
    { $unset: 'attemptType' }
  ]
);

printjson(swappedTickStyleRs);
