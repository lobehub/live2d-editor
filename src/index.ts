/**
 * @lobehub/live2d-editor: the Live2D-style editor as a React component.
 *
 *   import { Editor, setPlatform, configureEditor } from '@lobehub/live2d-editor';
 *   import '@lobehub/ui/theme.css'; import '@lobehub/ui/global.css'; import '@lobehub/ui/style.css';
 *   setPlatform(myPlatform);                       // account, AI, storage; default: works are kept in this browser
 *   configureEditor({ assetsBase: '/editor/' });   // where sample/ and voices/ are served
 *   <Editor />
 *
 * The editor talks to the outside world only through `PlatformServices` (see ./platform/types.ts).
 */
export { App as Editor } from './ui/App.tsx';
export type { EditorSlots } from './ui/slots.tsx';
export { addMessages, detectLang, getLang, localeOf, setLang, subscribeLang, t, useLang, type Lang } from './ui/i18n.ts';
export { type Account, useAccount } from './ui/account.tsx';
export { configureEditor, configuredAgentSplitUrl, type EditorConfig } from './config.ts';
export { extractImportFileName, normalizeImportUrl, parseImportParams, stripImportParams, type ImportUrlRequest } from './lib/importUrl.ts';
export * from './platform/contract.ts';
export { getPlatform, hasStore, hasWorkshop, setPlatform } from './platform/index.ts';
export type { PlatformServices } from './platform/types.ts';
export { sniffAudioType, sniffFileType, sniffImageType, withRealType } from './lib/imageType.ts';
export { CREDITS_PER_DOLLAR, type ModelPricing } from './lib/imageCost.ts';
export * from './lib/billing.ts';
export * from './lib/splitPlan.ts';
export {
  appendSingleLayerOutpaintAddendum,
  buildEdgeOutpaintPrompt,
  buildSingleLayerOutpaintAddendum,
  compositeOutpaintedImage,
  computeOutpaintLayout,
  computeSingleLayerExpandGeom,
  CROPPED_EDGES,
  detectCroppedEdges,
  detectLayerClippedEdges,
  detectMaskCroppedEdges,
  eligibleCroppedEdgesForLayer,
  expandCanvasToFitParts,
  mergeEdgeCropWithSuitability,
  prepareOutpaintCanvas,
  type CroppedEdge,
  type CroppedEdgeBox,
  type EdgeContactSpan,
  type EdgeCropReport,
  type ExpandedCanvasResult,
  type OutpaintCompositeResult,
  type OutpaintLayout,
} from './core/edgeOutpaint.ts';
export {
  assemblePsdLayers,
  buildPartsPsd,
  buildSeeThroughSidecar,
  cubismFolderOf,
  encodePackBitsRow,
  isReferenceGuideName,
  readPsd,
  resolvePsdLayerPartId,
  toCubismLayerName,
  writePsd,
  type BuildPartsPsdOptions,
  type PsdAssembleResult,
  type PsdDocument,
  type PsdLayer,
  type PsdWriteDocument,
  type PsdWriteLayer,
  type SeeThroughSidecar,
} from './core/psd.ts';
export {
  buildCubism5Bundle,
  buildCubismCdi3,
  buildCubismExpressions,
  buildCubismPhysics3,
  type CubismBundleOptions,
  type CubismBundleResult,
  type CubismCdi3,
  type CubismExp3,
  type CubismPhysics3,
} from './core/cubismBundle.ts';
export {
  buildWindStressPhysics,
  evaluateMotionStressQA,
  MOTION_STRESS_POSES,
  type MotionStressCheck,
  type MotionStressCheckKind,
  type MotionStressOptions,
  type MotionStressPoseDef,
  type MotionStressPoseId,
  type MotionStressPoseResult,
  type MotionStressReport,
} from './core/motionStressQA.ts';
export {
  syncRefinedPsd,
  type ExistingRigSnapshot,
  type PsdSyncSummary,
  type SyncRefinedPsdOptions,
  type SyncRefinedPsdResult,
} from './core/psdSync.ts';
export {
  alignLayerScaleAndTranslate,
  alignLayerToSource,
  analyzeArmChestSeam,
  anchorArmShoulderPivots,
  applyScaleToLayer,
  carveDuplicateLimbsFromBody,
  carveFrontHairFaceHole,
  cleanFaceBrowResidue,
  cleanFaceFeatureResidue,
  dropStrayNoise,
  evaluateCompositeQA,
  evaluateSourceAlignment,
  extendArmUnderBody,
  extendHairRootsUnderParent,
  extendNeckUnderFace,
  extendShoulderCapUnderTorso,
  facialFeatureBoxesOf,
  harmonizeFaceVariantsToFace,
  healSkirtHemCreaseOnLegs,
  inferOcclusionZOrder,
  isDynamicVariantId,
  isLayerMisplaced,
  padAlphaEdges,
  promoteOccludingArmSegments,
  pruneBogusResidualLimbAccessories,
  recoverDriftedLayerOffset,
  recoverMissingNeckFromSource,
  refinePlacedLayer,
  restoreTuckedFrontHands,
  restoreVisibleSourcePixels,
  sanitizeClosedEyeVariants,
  sanitizeNeckLayerOrder,
  shrinkBackHairCrown,
  solveOcclusionDag,
  splitLeftRightCC,
  transferSourceRgb,
  type AlignOptions,
  type ArmChestSeamAnalysis,
  type ArmChestSeamRow,
  type BrowMaskLayer,
  type CleanBrowResidueOptions,
  type ClosedEyeRepairReason,
  type ClosedEyeSanitizeResult,
  type CompositeQAReport,
  type DriftCheckOptions,
  type LayerQAMetrics,
  type NeckRecoveryOptions,
  type NeckRecoveryResult,
  type NeckSanitizeResult,
  type OcclusionConflict,
  type OcclusionDagOptions,
  type OcclusionDagResult,
  type OcclusionZOptions,
  type RestoreLayerInput,
  type RestoreSourceOptions,
  type RestoreSourceStats,
  type ScaleAlignOptions,
  type ShoulderCapExtendOptions,
  type ShoulderCapExtendResult,
  type ScaleAlignResult,
  type SourceAlignmentScore,
  type SourceForegroundMask,
} from './core/splitRefine.ts';
export {
  decontaminateAlphaEdges,
  decontaminatePartsEdges,
  evaluateProductionQA,
  isSoftTranslucentPart,
  measureEdgeHalo,
  measurePixelOverlap,
  type EdgeDecontaminateOptions,
  type EdgeDecontaminateResult,
  type EdgeHaloStats,
  type ProductionGrade,
  type ProductionIssue,
  type ProductionIssueCode,
  type ProductionIssueSeverity,
  type ProductionQAReport,
  type ProductionQAScores,
} from './core/productionQA.ts';
export {
  appendRepairAddendum,
  autoHealProductionQA,
  modelPartToRedrawLayerId,
  planTargetedRedraws,
  solveJointPivotFromContact,
  type AutoHealAction,
  type AutoHealOptions,
  type AutoHealResult,
  type AutoHealStepKind,
  type TargetedRedrawPlan,
} from './core/qaAutoHeal.ts';
export {
  compositeRestPartsRaw,
  computeFidelityDiff,
  fidelityDiffToCompositeQA,
  type DiffHotspot,
  type FidelityDiffOptions,
  type FidelityDiffReport,
} from './core/fidelityDiff.ts';
export {
  alignMouthVariantsToLips,
  applyCommercialStage2,
  deriveExpressionFxLayers,
  EXPRESSION_FX_KINDS,
  FX_PARAM_BY_KIND,
  FX_PART_IDS,
  hasExpressionFx,
  subdivideArticulatedArms,
  subdivideArticulatedLegs,
  subdivideCommercialEyes,
  subdivideCommercialMouth,
  subdivideFineHairStrands,
  subdivideLayeredSkirt,
  toggleExpressionFx,
  type ArticulatedArmOptions,
  type ArticulatedLegOptions,
  type CommercialEyeOptions,
  type CommercialMouthOptions,
  type CommercialStage2Options,
  type CommercialStage2Result,
  type CommercialStage2Stats,
  type ExpressionFxOptions,
  type FineHairStrandOptions,
  type LayeredSkirtOptions,
} from './core/commercialSplit.ts';
export {
  assembleHybridBackbone,
  deriveProceduralLayers,
  extractResidualAccessories,
  foldSkippedParts,
  healBackboneLayerSeams,
  rescaleBackbonePartsToSource,
  subdivideHairLayers,
  type HairSubdivideOptions,
  type HybridBackboneOptions,
  type HybridBackboneResult,
  type HybridBackboneStats,
  type ProceduralEffectsOptions,
  type ResidualAccessoryOptions,
  type SeamHealOptions,
} from './core/hybridSplit.ts';
export {
  applyBrushStroke,
  deletePart,
  findMergeDownTarget,
  mergeParts,
  reorderPartZ,
  updatePartProps,
  wouldCreateClipCycle,
  type BrushMode,
  type BrushPoint,
  type BrushStroke,
  type PartPropsPatch,
} from './core/layerEdit.ts';
export {
  computeLineSplitMask,
  computePointSplitMask,
  nextSplitPartId,
  splitPartAtPoint,
  splitPartByLine,
  type LineSplitOptions,
  type LocalSplitMode,
  type LocalSplitResult,
  type PointSplitOptions,
  type SplitPreviewMask,
} from './core/layerSplit.ts';
export { cleanReferenceBackground, detectLayout, extractForeground } from './core/segmentation.ts';
export {
  alignEyeScleraToPeers,
  ensureEyeIrisesInSclera,
  sanitizeEyeHighlightsInSclera,
  stripOpaqueFlatBackdrop,
  type EyeHighlightSanitizeResult,
  type EyeIrisRecoveryResult,
  type EyeScleraAlignResult,
} from './core/splitRefine.ts';
export { createLocalPlatform, type LocalPlatformOptions } from './platform/local.ts';
export { indexedDb, type LocalDb, memoryDb } from './platform/localDb.ts';
