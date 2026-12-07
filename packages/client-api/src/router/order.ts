import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { NotificationService } from "@ebox/notifications";

import { createTRPCRouter, protectedCustomerProcedure } from "../trpc";

export const orderRouter = createTRPCRouter({
  getAllOrders: protectedCustomerProcedure.query(async ({ ctx }) => {
    const orders = await ctx.db.order.findMany({
      where: {
        OR: [
          // User's own orders
          { customerId: ctx.session.userId },
          // TODO: update trusted contact logic
          {
            OrderSharedAccess: {
              some: {
                sharedWithId: ctx.session.userId,
              },
            },
          },
        ],
      },
      include: {
        customer: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
          },
        },
        shippedLocation: {
          select: {
            name: true,
            address: true,
          },
        },
        lineItems: {
          orderBy: { position: "asc" },
          select: {
            id: true,
            title: true,
            quantity: true,
            price: true,
            imageUrl: true,
          },
        },
      },
      orderBy: [
        {
          pickedUpAt: {
            sort: "desc",
            nulls: "first",
          },
        },
      ],
    });

    return orders.map((order) => ({
      ...order,
      directlyOwned: order.customerId === ctx.session.userId,
    }));
  }),
  get: protectedCustomerProcedure
    .input(
      z.object({
        orderId: z.number().nonnegative(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const order = await ctx.db.order.findUnique({
        where: {
          id: input.orderId,
          OR: [
            // User's own orders
            { customerId: ctx.session.userId },
            // TODO: update trusted contact logic
            {
              OrderSharedAccess: {
                some: {
                  sharedWithId: ctx.session.userId,
                },
              },
            },
          ],
        },
        include: {
          customer: {
            select: {
              firstName: true,
              lastName: true,
              email: true,
              phoneNumber: true,
            },
          },
          shippedLocation: {
            select: {
              name: true,
              address: true,
            },
          },
          lineItems: {
            orderBy: { position: "asc" },
            select: {
              id: true,
              title: true,
              quantity: true,
              price: true,
              imageUrl: true,
            },
          },
        },
      });

      if (!order) {
        console.error(
          `Order ID ${input.orderId} was not found or User ID ${ctx.session.userId} is not an owner or has shared access.`,
        );
        throw new TRPCError({
          code: "NOT_FOUND",
          message:
            "Order was not found or user is not owner or has been granted shared access.",
        });
      }

      return {
        ...order,
        directlyOwned: order.customerId === ctx.session.userId,
      };
    }),
  getShareAccesses: protectedCustomerProcedure
    .input(
      z.object({
        orderId: z.number().nonnegative(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { orderId } = input;
      return await ctx.db.orderSharedAccess.findMany({
        where: {
          orderId,
          grantedById: ctx.session.userId,
        },
        select: {
          orderId: true,
          sharedWithId: true,
          createdAt: true,
        },
      });
    }),
  share: protectedCustomerProcedure
    .input(
      z.object({
        orderId: z.number().nonnegative(),
        trustedContactId: z.string(), // must be a CustomerAccount.id
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { orderId, trustedContactId } = input;
      const userId = ctx.session.userId;

      // 1. Check the order belongs to the current user
      const order = await ctx.db.order.findFirst({
        where: {
          id: orderId,
          customerId: userId,
        },
      });

      if (!order) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Order not found or you are not the owner.",
        });
      }

      // 2. Check that trustedContactId is an ACTIVE trusted contact of the caller
      const isTrusted = await ctx.db.trustedContact.findUnique({
        where: {
          accountHolderId_trustedContactId: {
            accountHolderId: userId,
            trustedContactId,
          },
        },
      });

      if (!isTrusted || isTrusted.status !== "ACTIVE") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "This user is not an active trusted contact.",
        });
      }

      // 3. Create the share (if it doesn't already exist)
      const existingShare = await ctx.db.orderSharedAccess.findUnique({
        where: {
          orderId_sharedWithId: {
            orderId,
            sharedWithId: trustedContactId,
          },
        },
      });

      if (existingShare) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "This order has already been shared with the contact.",
        });
      }

      // 4. Create the share
      const orderShare = await ctx.db.orderSharedAccess.create({
        data: {
          orderId,
          sharedWithId: trustedContactId,
          grantedById: userId,
        },
      });

      // Notify the trusted contact that an order was shared with them
      const notificationService = new NotificationService(ctx.db);
      await notificationService.send({
        userId: trustedContactId,
        type: "ORDER_SHARED",
        message: `An order (#${(order.vendorOrderId.startsWith("DEFAULT_") ? order.id : order.vendorOrderId.replace(/^#/, ""))}) has been shared with you.`,
        orderId,
      });

      return orderShare;
    }),
  unshare: protectedCustomerProcedure
    .input(
      z.object({
        orderId: z.number().nonnegative(),
        trustedContactId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { orderId, trustedContactId } = input;
      const userId = ctx.session.userId;

      // 1. Verify the order belongs to the caller
      const order = await ctx.db.order.findFirst({
        where: {
          id: orderId,
          customerId: userId,
        },
      });

      if (!order) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Order not found or you are not the owner.",
        });
      }

      // 2. Check if the order is shared with the contact
      const share = await ctx.db.orderSharedAccess.findUnique({
        where: {
          orderId_sharedWithId: {
            orderId,
            sharedWithId: trustedContactId,
          },
        },
      });

      if (!share) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "No share exists for this order and trusted contact.",
        });
      }

      // 3. Delete the share
      await ctx.db.orderSharedAccess.delete({
        where: {
          orderId_sharedWithId: {
            orderId,
            sharedWithId: trustedContactId,
          },
        },
      });

      // Notify the trusted contact that access was revoked
      const notificationService = new NotificationService(ctx.db);
      await notificationService.send({
        userId: trustedContactId,
        type: "ORDER_UNSHARED",
        message: `Access to order (#${(order.vendorOrderId.startsWith("DEFAULT_") ? order.id : order.vendorOrderId.replace(/^#/, ""))}) has been revoked.`,
        orderId,
      });

      return { success: true };
    }),
});
