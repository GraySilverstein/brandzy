import crypto from 'node:crypto';
import { PublishingAdapter, PublishRequest, PublishResult } from './publishing-adapter.interface.js';

export class MockPublishingAdapter implements PublishingAdapter {
  constructor(public readonly providerName: 'instagram' | 'facebook' | 'email' = 'instagram') {}

  async publish(request: PublishRequest): Promise<PublishResult> {
    // Simulate brief network latency (50-150ms)
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Support intentional failure testing via metadata or specific strings
    if (request.content.includes('[SIMULATE_FAILURE]')) {
      return {
        success: false,
        isSimulated: true,
        error: `Simulated provider error for ${this.providerName}: API rate limit or authentication token expired`,
        publishedAt: new Date().toISOString(),
      };
    }

    const postId = `${this.providerName}_mock_${crypto.randomUUID().slice(0, 8)}`;
    const permalink =
      this.providerName === 'instagram'
        ? `https://instagram.com/p/${postId}`
        : this.providerName === 'facebook'
        ? `https://facebook.com/posts/${postId}`
        : `https://app.brandzymarketing.ai/emails/${postId}`;

    return {
      success: true,
      providerPostId: postId,
      permalink,
      isSimulated: true,
      publishedAt: new Date().toISOString(),
    };
  }
}
