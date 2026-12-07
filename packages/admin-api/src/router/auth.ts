import { z } from "zod";

import { verifyPickupToken } from "../lib/pickup-token";
import { createTRPCRouter, protectedAdminProcedure } from "../trpc";

export const authRouter = createTRPCRouter({
  authenticateAuthorizedPickupToken: protectedAdminProcedure
    .input(
      z.object({
        pickupToken: z.string(),
      }),
    )
    .output(
      z.discriminatedUnion("authorized", [
        z.object({
          authorized: z.literal(true),
          orderId: z.number(),
          customerId: z.string(),
          portraitUrl: z.string(),
          firstName: z.string(),
          lastName: z.string(),
          isTrustedContact: z.boolean(),
        }),
        z.object({
          authorized: z.literal(false),
          message: z.string(),
        }),
      ]),
    )
    .mutation(async ({ ctx, input }) => {
      const result = await verifyPickupToken(
        ctx.db,
        ctx.session.userId,
        input.pickupToken,
      );
      if (!result.authorized) return result;

      const { order, picker, isTrustedContact } = result;
      return {
        authorized: true,
        orderId: order.id,
        customerId: picker.id,
        portraitUrl: picker.photoLink,
        firstName: picker.firstName,
        lastName: picker.lastName,
        isTrustedContact,
      };
    }),
});
