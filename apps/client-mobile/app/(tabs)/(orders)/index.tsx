import {
  ActivityIndicator,
  FlatList,
  Pressable,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Image } from "expo-image";
import { Link } from "expo-router";
import VirtualAddressBanner from "@/components/VirtualAddressBanner";
import { api } from "@/trpc/react";
import { displayOrderNumber } from "@/utils/order-number";

import type { RouterOutput } from "@ebox/client-api";

import QRModal from "./qr-modal";

type OrderView = RouterOutput["order"]["getAllOrders"][number];

const getShippingStatus = (order: OrderView) => {
  if (order.pickedUpAt) return "Picked Up";
  if (order.deliveredDate) return "Delivered";
  if (order.processedAt) return "Processed";
  return "In transit";
};

const OrderCard = ({ order }: { order: OrderView }) => {
  const { pickedUpAt, deliveredDate, shippedLocation, directlyOwned } = order;
  // Only show a real product image (first line item that has one); never a
  // placeholder stand-in. `lineItems` may be absent on an older API (deploy skew).
  const thumbnailUrl =
    order.lineItems?.find((item) => item.imageUrl)?.imageUrl ?? null;

  return (
    <Link href={`/(tabs)/(orders)/order-detail?id=${order.id}`} asChild>
      <Pressable className="w-full border border-b-0 border-[#e4e4e7] bg-white p-4">
        <View className="flex flex-row items-center gap-x-4">
          {thumbnailUrl ? (
            <Image
              source={{ uri: thumbnailUrl }}
              style={{ height: 96, width: 96, borderRadius: 8 }}
              contentFit="cover"
            />
          ) : null}
          <View className="flex flex-1 gap-y-2">
            <View className="flex flex-row items-center gap-x-2">
              <Text className="text-base font-semibold text-gray-800">
                Order #{displayOrderNumber(order.id, order.vendorOrderId)}
              </Text>
              {!directlyOwned && (
                <View className="rounded-full bg-yellow-100 px-2 py-1">
                  <Text className="text-xs font-medium text-yellow-600">
                    Shared
                  </Text>
                </View>
              )}
            </View>
            <Text className="text-sm text-gray-600">
              {getShippingStatus(order)}
            </Text>
            {deliveredDate && (
              <Text className="text-sm text-[#575959]">
                Delivered to {shippedLocation.name}
              </Text>
            )}
            {deliveredDate && !pickedUpAt ? (
              <QRModal orderId={order.id} />
            ) : pickedUpAt ? (
              <Text className="text-xs text-green-600">Already Picked Up</Text>
            ) : null}
          </View>
        </View>
      </Pressable>
    </Link>
  );
};

export default function Page() {
  const { data: orders, isLoading, error } = api.order.getAllOrders.useQuery();

  return (
    <SafeAreaView style={{ backgroundColor: "#ffffff", flex: 1 }}>
      <View className="flex-1">
        <Text className="mb-4 text-2xl font-semibold">Order History</Text>

        <VirtualAddressBanner />

        {isLoading && <ActivityIndicator size="large" color="#000" />}
        {error && <Text className="text-red-500">Failed to load orders.</Text>}

        <FlatList
          data={orders}
          keyExtractor={(item) => item.id.toString()}
          renderItem={({ item }) => <OrderCard order={item} />}
          ItemSeparatorComponent={() => (
            <View className="h-[1px] bg-gray-200" />
          )}
          ListEmptyComponent={
            <Text className="text-center text-gray-500">No orders found.</Text>
          }
        />
      </View>
    </SafeAreaView>
  );
}
