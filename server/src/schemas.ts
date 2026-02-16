import { z } from "zod";

export const SendOtpSchema = z.object({
  phone: z.string().min(6).max(20)
});

export const VerifyOtpSchema = z.object({
  phone: z.string().min(6).max(20),
  otp: z.string().min(4).max(8)
});

export const UpdateProfileSchema = z.object({
  displayName: z.string().min(1).max(50).optional(),
  visibleNearby: z.boolean().optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  social: z
    .object({
      instagram: z.string().max(100).optional(),
      snapchat: z.string().max(100).optional(),
      x: z.string().max(100).optional(),
      tiktok: z.string().max(100).optional(),
      linkedin: z.string().max(200).optional(),
      website: z.string().max(200).optional()
    })
    .partial()
    .optional()
});

export const NearbyQuerySchema = z.object({
  lat: z.coerce.number().finite().min(-90).max(90),
  lng: z.coerce.number().finite().min(-180).max(180),
  radiusMeters: z.coerce.number().int().min(10).max(5000).default(250)
});

export const FriendRequestCreateSchema = z.object({
  toUserId: z.string().min(1)
});

export const FriendRequestAcceptSchema = z.object({
  requestId: z.string().min(1)
});

export const SendMessageSchema = z.object({
  toUserId: z.string().min(1),
  body: z.string().min(1).max(2000)
});

