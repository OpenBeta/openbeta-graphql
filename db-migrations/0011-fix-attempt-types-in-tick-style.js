// 0009 only matched lowercase values, so these Mountain Project boulder ticks were never fixed.
const boulderTickRs = db.ticks.updateMany(
  { style: { $in: ['Send', 'Flash', 'Attempt'] } },
  [
    { $set: { style: 'Boulder', attemptType: '$style' } }
  ]
);

// OpenBeta stores Mountain Project's "Fell/Hung" as "Attempt"
const hungTickRs = db.ticks.updateMany(
  { attemptType: 'Hung' },
  { $set: { attemptType: 'Attempt' } }
);

printjson(boulderTickRs);
printjson(hungTickRs);
