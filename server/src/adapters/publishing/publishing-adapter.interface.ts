export interface PublishRequest {
  organizationId: string;
  campaignId: string;
  assetId: string;
  channel: 'instagram' | 'facebook' | 'email' | 'general';
  content: string;
  mediaUrls?: string[];
  scheduledTime?: string;
  metadata?: Record<string, any>;
}

export interface PublishResult {
  success: boolean;
  providerPostId?: string;
  permalink?: string;
  isSimulated: boolean;
  error?: string;
  publishedAt: string;
}

export interface PublishingAdapter {
  readonly providerName: string;
  publish(request: PublishRequest): Promise<PublishResult>;
}
