/**
 * What the editor needs from the platform around it: the signed-in account, AI calls, where projects and the gallery are stored,
 * and publishing. The editor only calls the functions exported by ./index.ts; the platform decides how they are served. Without
 * one set, the editor uses the local platform (./local.ts). The LobeHub platform is a separate package built on this interface.
 */
import type { ModelPricing } from '../lib/imageCost.ts';
import type { DetectedFaceLayout, DetectedPart, SplitArtworkAnalysis } from '../lib/splitPlan.ts';
import type {
  AccountBilling, CharacterGender, CloneVoiceInput, CloneVoiceResult, CommunityRecipe, CommunityRecipeSort, DraftDetail, DraftRow, GalleryItem, GenerateRequest, GeneratedImage, ImageModelOption, ProjectDetail, ProjectRow, PublishRecipeInput, SaveInput, SaveVoiceInput,
  SessionInfo, SpeechOptions, StorePublishInput, StorePublishResult, StoreSubmission, SubmitInput, UpdateVoiceInput, VersionRow, VoiceLibraryItem, WorkshopItem, WorkshopTerms,
} from './contract.ts';

export interface PlatformServices {
  account: {
    /** Enables rolling-plan overflow spend so existing top-up balance can fund requests once the window is full. */
    enableOverflow?(): Promise<boolean>;
    /** Reads the signed-in account's current plan, balance and rolling-window state. Null when unavailable. */
    fetchBilling?(): Promise<AccountBilling | null>;
    fetchSession(): Promise<SessionInfo>;
    signInUrl(to?: string): string;
    signOut(): Promise<void>;
  };
  /** AI generation and understanding. Every call may reject with `NotSignedInError`. */
  ai: {
    askAssistant(messages: { content: string; role: 'assistant' | 'system' | 'user' }[], schema: object): Promise<unknown>;
    cloneVoice?(input: CloneVoiceInput): Promise<CloneVoiceResult>;
    createImageTopic(): Promise<string>;
    detectFaceLayout?(imageUrl: string): Promise<DetectedFaceLayout | null>;
    /** Optional unified pre-split artwork analysis (detects visible standard parts + custom accessories + bboxes). */
    analyzeSplitParts?(imageUrl: string): Promise<SplitArtworkAnalysis | null>;
    detectParts(imageUrl: string): Promise<DetectedPart[]>;
    fetchGeneratedBlob(url: string): Promise<Blob>;
    /** Optional server-proxied fetch for importing a remote layered `.zip` / `.psd` / `.png` (e.g. exported by a LobeHub Agent). */
    fetchImportFile?(url: string): Promise<{ blob: Blob; name: string }>;
    fetchImagePricing(): Promise<ModelPricing | null>;
    /** Optional map of enabled TTS models (`modelId -> ModelPricing`) on the signed-in account for live voice cost estimates. */
    fetchTtsPricing?(): Promise<Record<string, ModelPricing>>;
    /** Optional list of enabled image-generation models on the signed-in account, with schemas & live pricing. */
    listImageModels?(): Promise<ImageModelOption[]>;
    /** A link an image tag can show for a generated picture's address. */
    generatedImageUrl(url: string): string;
    generateImage(req: GenerateRequest, opts?: { onStatus?: (s: string) => void; signal?: AbortSignal }): Promise<GeneratedImage>;
    /** Optional batch generation returning 1–4 candidate images for `req.imageNum`. */
    generateImages?(req: GenerateRequest, opts?: { onStatus?: (s: string) => void; signal?: AbortSignal }): Promise<GeneratedImage[]>;
    synthesizeSpeech(text: string, opts?: SpeechOptions): Promise<{ blob: Blob; ext: 'mp3' | 'ogg' | 'wav' }>;
    uploadReference(blob: Blob, fileName: string): Promise<string>;
  };
  gallery: {
    addToGallery(file: Blob, meta: { description?: string; name: string; origin: GalleryItem['origin']; sourceId?: string }): Promise<{ created: boolean; item: GalleryItem }>;
    deleteGalleryItem(id: string): Promise<void>;
    fetchGalleryBlob(id: string): Promise<Blob>;
    /** A link usable in an image tag; may be empty until the item has been listed. */
    galleryFileUrl(id: string, kind?: 'full' | 'thumb'): string;
    listGallery(origin?: GalleryItem['origin']): Promise<GalleryItem[]>;
  };
  projects: {
    deleteDraft(id: string): Promise<void>;
    deleteProject(id: string): Promise<void>;
    fetchProjectFile(id: string, name: string, version?: number, draft?: boolean, lookId?: string): Promise<Blob>;
    getDraft(id: string): Promise<DraftDetail>;
    getProject(id: string, version?: number, lookId?: string): Promise<ProjectDetail>;
    listDrafts(): Promise<DraftRow[]>;
    listProjects(): Promise<ProjectRow[]>;
    listVersions(id: string, lookId?: string): Promise<VersionRow[]>;
    newProjectId(): string;
    noteVersion(id: string, version: number, note: string, lookId?: string): Promise<void>;
    pinVersion(id: string, version: number, pinned: boolean, lookId?: string): Promise<void>;
    projectFileUrl(id: string, name: string, version?: number, draft?: boolean, lookId?: string): string;
    removeVersion(id: string, version: number, lookId?: string): Promise<void>;
    renameProject(id: string, name: string): Promise<ProjectRow>;
    restoreVersion(id: string, version: number, lookId?: string): Promise<ProjectRow>;
    saveDraft(input: SaveInput & { id: string }): Promise<DraftRow>;
    saveProject(input: SaveInput): Promise<ProjectRow>;
  };
  /** Personal voice library (reusable cloned voices with sample auditioning). */
  voices?: {
    deleteVoice(id: string): Promise<void>;
    listVoices(): Promise<VoiceLibraryItem[]>;
    renameVoice(id: string, name: string): Promise<VoiceLibraryItem>;
    saveVoice(input: SaveVoiceInput): Promise<VoiceLibraryItem>;
    updateVoice?(id: string, patch: UpdateVoiceInput): Promise<VoiceLibraryItem>;
    voiceSampleUrl(id: string): string;
  };
  /** Community character generation recipes (discover, publish, like, and one-click remix). */
  recipes?: {
    deleteRecipe(id: string): Promise<void>;
    listRecipes(opts?: { gender?: CharacterGender; mine?: boolean; sort?: CommunityRecipeSort }): Promise<CommunityRecipe[]>;
    publishRecipe(input: PublishRecipeInput): Promise<CommunityRecipe>;
    remixRecipe(id: string): Promise<void>;
    toggleLikeRecipe(id: string): Promise<{ liked: boolean; likesCount: number }>;
  };
  /** Publishing to a community workshop; leave out to hide the entry. */
  workshop?: {
    getTerms(): Promise<WorkshopTerms>;
    listMine(): Promise<WorkshopItem[]>;
    listWorkshop(tag?: string): Promise<WorkshopItem[]>;
    reportItem(input: { contact?: string; itemId: string; reason: string }): Promise<void>;
    submitItem(input: SubmitInput): Promise<WorkshopItem>;
    withdrawItem(id: string): Promise<void>;
    workshopFileUrl(id: string, what: { kind: 'thumb' } | { name: string }): string;
  };
  /** Submitting a finished character pack to the LobePet store; leave out to hide the entry. */
  store?: {
    listMine(): Promise<StoreSubmission[]>;
    /** Uploads the pack and asks the store to check it; rejects with `StorePublishError` when it cannot be sent. */
    publish(input: StorePublishInput, opts?: { onStatus?: (status: string) => void }): Promise<StorePublishResult>;
  };
}
