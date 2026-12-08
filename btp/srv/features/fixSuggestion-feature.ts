import { log } from '@sap/cds';

const LOG = log('FixSuggestionFeature');

const LEVEL_BONUS: Record<string, number> = { A: 0, B: 5, C: 15, D: 25 };

const getPriority = (totalScore: number): string => {
  if (totalScore >= 100) return 'Hoch';
  if (totalScore >= 50) return 'Mittel';
  return 'Niedrig';
};

const getConfidence = (
  successorCount: number,
  successorType: string | undefined
): string => {
  if (successorCount > 1) return 'Mittel';
  return successorType === 'CDS_STOB' ? 'Hoch' : 'Niedrig';
};


export const createFixSuggestions = async (subject: any): Promise<number> => {
  const developmentObject = await SELECT.one.from(subject);
  if (!developmentObject) {
    return 0;
  }
  const { objectType, objectName, devClass, systemId, version_ID } =
    developmentObject;

  const findings: any[] = await SELECT.from(
    'kernseife.db.DevelopmentObjectFindings'
  ).where({ objectType, objectName, devClass, systemId, version_ID });

  // Alte regelbasierte Vorschläge dieses Objekts ersetzen
 await DELETE.from('kernseife.db.FixSuggestions').where({
    objectType,
    objectName,
    devClass,
    systemId,
    source: { in: ['RULE', 'RELEASE'] }
  });

  const entries: any[] = [];
  const seen = new Set<string>();

  for (const finding of findings) {
    const key = `${finding.refObjectType}:${finding.refObjectName}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const rating: any = await SELECT.one
      .from('kernseife.db.Ratings')
      .where({ code: finding.code });
    const level: string = rating?.level ?? '';
    const totalScore: number = finding.total ?? 0;
    const prioPoints = totalScore + (LEVEL_BONUS[level] ?? 0);
    const priority = getPriority(totalScore);

 const successors: any[] = await SELECT.from(
      'kernseife.db.ClassificationSuccessors'
    ).where({
      classification_objectType: finding.refObjectType,
      classification_objectName: finding.refObjectName
    });

    for (const successor of successors) {
      entries.push({
        objectType,
        objectName,
        devClass,
        systemId,
        refObjectType: finding.refObjectType,
        refObjectName: finding.refObjectName,
        successor: successor.objectName,
        suggestion: `${finding.refObjectName} durch ${successor.objectName} ersetzen`,
        totalScore,
        level,
        prioPoints,
        priority,
        confidence: getConfidence(
          successors.length,
          successor.objectType
        ),
        source: 'RULE'
      });
    }

    // Kein Nachfolger in den Classifications: in der Release Information suchen
    if (successors.length === 0) {
      const releaseStates: any[] = await SELECT.from(
        'kernseife.db.ReleaseStates'
      ).where({
        objectType: finding.refObjectType,
        objectName: finding.refObjectName
      });

      for (const releaseState of releaseStates) {
        const releaseSuccessors: any[] = await SELECT.from(
          'kernseife.db.ReleaseStateSuccessors'
        ).where({ releaseState_ID: releaseState.ID });

        for (const successor of releaseSuccessors) {
            entries.push({
            objectType,
            objectName,
            devClass,
            systemId,
            refObjectType: finding.refObjectType,
            refObjectName: finding.refObjectName,
            successor: successor.objectName,
            suggestion: `${finding.refObjectName} durch ${successor.objectName} ersetzen`,
            totalScore,
            level,
            prioPoints,
            priority,
            confidence: getConfidence(
              releaseSuccessors.length,
              successor.objectType
            ),
            source: 'RELEASE'
          });
        }
      }
    }
 
  }

  if (entries.length > 0) {
    await INSERT.into('kernseife.db.FixSuggestions').entries(entries);
  }
  LOG.info('Fix suggestions created', { objectName, count: entries.length });
  return entries.length;
};