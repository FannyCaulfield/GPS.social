import { BskyAgent } from '@atproto/api';
import { pgAccountRepository } from '../repositories/auth/pg-account-repository';
import { pgSocialAccountRepository } from '../repositories/auth/pg-social-account-repository';
import { pgMastodonInstanceRepository } from '../repositories/auth/pg-mastodon-instance-repository';
import { Provider, RefreshResult, TokenData, TokenUpdate } from '../types/account';
// import { supabaseAdapter } from '../supabase-adapter';
// import { supabase } from '../supabase';
import logger from '../log_utils';

export class AccountService {
  constructor() {
    // pgAccountRepository is a singleton object, no instantiation needed
  }

  private isBlueskyInvalidRefreshTokenError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const lowerMessage = message.toLowerCase();
    return lowerMessage.includes('invalid_grant')
      || lowerMessage.includes('invalid refresh')
      || lowerMessage.includes('credentials might get revoked')
      || lowerMessage.includes('token has expired or been revoked');
  }


  async verifyAndRefreshBlueskyToken(userId: string): Promise<RefreshResult> {
    const account = await pgAccountRepository.getProviderAccount('bluesky', userId);
    if (!account) {
      logger.logError('Security', 'No Bluesky account found for user:', userId);
      return { success: false, error: 'No Bluesky account found', requiresReauth: true };
    }

    // Tokens from pgAccountRepository.getProviderAccount() are already decrypted. Do NOT decrypt again.
    if (!account.refresh_token) {
      logger.logWarning('Security', 'Missing Bluesky refresh token for user:', userId);
      return {
        success: false,
        error: 'Missing Bluesky refresh token',
        requiresReauth: true,
        errorCode: 'BlueskyRefreshTokenMissing',
      };
    }

    try {
      const did: string = account.provider_account_id;

      const { getRedis } = await import('../services/redisClient');
      const redis = getRedis();
      const redisKey = `bsky:session:${did}`;
      const raw = await redis.get(redisKey);

      if (!raw) {
        logger.logWarning('Security', `No OAuth session found in Redis for DID: ${did}`, userId);
        return { 
          success: false, 
          error: 'Missing OAuth session in Redis',
          requiresReauth: true 
        };
      }

      const sessionData = JSON.parse(raw);
      const tokenSet = sessionData?.tokenSet || {};
      const scope: string | undefined = tokenSet.scope;

      if (!scope || !scope.includes('atproto')) {
        logger.logError('Security', `Token scope invalid: ${scope ?? 'none'}`, userId);
        return {
          success: false,
          error: 'Invalid token scope',
          requiresReauth: true,
        };
      }

      const redisAccessToken = tokenSet.access_token;
      const redisRefreshToken = tokenSet.refresh_token;
      const redisExpiresAt = typeof tokenSet.expires_at === 'number'
        ? tokenSet.expires_at
        : typeof tokenSet.expires_in === 'number'
          ? Math.floor(Date.now() / 1000) + tokenSet.expires_in
          : account.expires_at;

      if (redisRefreshToken && redisAccessToken && (redisAccessToken !== account.access_token || redisRefreshToken !== account.refresh_token || redisExpiresAt !== account.expires_at)) {
        await pgAccountRepository.updateTokens('bluesky', did, {
          access_token: redisAccessToken,
          refresh_token: redisRefreshToken,
          expires_at: redisExpiresAt ?? null,
        });
        logger.logInfo('Security', 'verifyAndRefreshBlueskyToken', 'Synchronized Bluesky tokens from Redis session to database', userId, {
          providerAccountId: did,
          hasRedisAccessToken: Boolean(redisAccessToken),
          hasRedisRefreshToken: Boolean(redisRefreshToken),
          expiresAt: redisExpiresAt ?? null,
        });
      }

      const { createBlueskyOAuthClient } = await import('../services/blueskyOAuthClient');
      const client = await createBlueskyOAuthClient();
      const liveSession: any = await (client as any).restore(did);

      if (!liveSession || typeof liveSession.dpopFetch !== 'function') {
        return {
          success: false,
          error: 'Failed to restore Bluesky OAuth session',
          requiresReauth: false,
          errorCode: 'BlueskySessionRestoreFailed',
        };
      }

      const sessionResponse = await liveSession.dpopFetch('https://bsky.social/xrpc/com.atproto.server.getSession');
      if (!sessionResponse.ok) {
        const responseText = await sessionResponse.text().catch(() => '');
        const errorMessage = `Bluesky OAuth session refresh failed (${sessionResponse.status}): ${responseText}`;
        if (this.isBlueskyInvalidRefreshTokenError(errorMessage)) {
          return {
            success: false,
            error: errorMessage,
            requiresReauth: true,
            errorCode: 'BlueskyRefreshTokenInvalid',
          };
        }
        return {
          success: false,
          error: errorMessage,
          requiresReauth: false,
          errorCode: 'BlueskySessionRefreshFailed',
        };
      }

      const refreshedRaw = await redis.get(redisKey);
      const refreshedSessionData = refreshedRaw ? JSON.parse(refreshedRaw) : liveSession;
      const refreshedTokenSet = refreshedSessionData?.tokenSet || liveSession?.tokenSet || {};
      const refreshedAccessToken = refreshedTokenSet.access_token;
      const refreshedRefreshToken = refreshedTokenSet.refresh_token;
      const expiresAt = typeof refreshedTokenSet.expires_at === 'number'
        ? refreshedTokenSet.expires_at
        : typeof refreshedTokenSet.expires_in === 'number'
          ? Math.floor(Date.now() / 1000) + refreshedTokenSet.expires_in
          : account.expires_at;

      if (!refreshedRefreshToken) {
        return {
          success: false,
          error: 'Missing Bluesky refresh token after refresh attempt',
          requiresReauth: true,
          errorCode: 'BlueskyRefreshTokenMissing',
        };
      }

      if (refreshedAccessToken && (refreshedAccessToken !== account.access_token || refreshedRefreshToken !== account.refresh_token || expiresAt !== account.expires_at)) {
        await pgAccountRepository.updateTokens('bluesky', did, {
          access_token: refreshedAccessToken,
          refresh_token: refreshedRefreshToken,
          expires_at: expiresAt ?? null,
        });
      }

      return { success: true };
    } catch (error: any) {
      logger.logError('Security', 'Token verification failed:', error.message);
      if (this.isBlueskyInvalidRefreshTokenError(error)) {
        return {
          success: false,
          error: error.message,
          requiresReauth: true,
          errorCode: 'BlueskyRefreshTokenInvalid',
        };
      }
      return { 
        success: false, 
        error: error.message,
        requiresReauth: false,
        errorCode: 'BlueskyRefreshAttemptFailed',
      };
    }
  }

  async verifyAndRefreshMastodonToken(userId: string): Promise<RefreshResult> {
    const account = await pgAccountRepository.getProviderAccount('mastodon', userId);
    if (!account) {
      logger.logWarning('Security', 'No Mastodon account found for user:', userId);
      return { success: false, error: 'No Mastodon account found', requiresReauth: true };
    }

    if (!account.scope?.includes('follow')) {
      logger.logWarning('Security', 'Account scope does not include "follow" permission:', userId);
      
      // Supprimer le compte de la table accounts uniquement
      // await this.repository.deleteAccount(userId, 'mastodon');
      
      return { success: false, error: 'Missing follow permission', requiresReauth: true };
    }


    const socialAccounts = await pgSocialAccountRepository.getSocialAccountsByUserId(userId);
    const mastodonInstance = socialAccounts.find((account) => account.provider === 'mastodon')?.instance || null;

    if (!mastodonInstance) {
      console.warn(' [AccountService.verifyAndRefreshMastodonToken] No Mastodon instance found for user:', userId);
      return { success: false, error: 'No Mastodon instance found', requiresReauth: true };
    }
    try {
      const response = await fetch(`${mastodonInstance}/api/v1/accounts/verify_credentials`, {
        headers: {
          'Authorization': `Bearer ${account.access_token}`
        }
      });

      if (!response.ok) {
        console.error(' [AccountService.verifyAndRefreshMastodonToken] Token validation failed:', response.status);
        
        // Specific handling for rate limit (429)
        if (response.status === 429) {
          return { 
            success: false, 
            error: 'Rate limit exceeded',
            requiresReauth: true,
            errorCode: 'MastodonRateLimit'
          };
        }
        
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      return { success: true };
    } catch (error: any) {
      console.error(' [AccountService.verifyAndRefreshMastodonToken] Token validation failed:', error.message);
      
      // Check if error message contains rate limit info
      const isRateLimit = error.message?.includes('429') || error.message?.includes('Too Many Requests');
      
      return { 
        success: false, 
        error: error.message,
        requiresReauth: true,
        errorCode: isRateLimit ? 'MastodonRateLimit' : undefined
      };
    }
  }

  async getAccountByProviderAndUserId(provider: string, userId: string): Promise<any | null> {
    try {
      return await pgAccountRepository.getProviderAccount(provider, userId);
    } catch (error) {
      console.error(`Error fetching account ${provider}:`, error);
      return null;
    }
  }

  isTokenValid(tokenData: TokenData): boolean {
    if (!tokenData.expires_at) return true;
    const expiryDate = new Date(tokenData.expires_at);
    const isValid = expiryDate > new Date();
    return isValid;
  }
}