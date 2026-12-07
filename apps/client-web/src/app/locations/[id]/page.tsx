"use client";

import { useParams } from "next/navigation";
import { env } from "@/env";
import { api } from "@/trpc/react";
import { format } from "date-fns";
import { Clock, DollarSign, Heart, MapPin, Package } from "lucide-react";

import { Badge } from "@ebox/ui/badge";
import { Button } from "@ebox/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@ebox/ui/card";
import { useToast } from "@ebox/ui/hooks/use-toast";
import { Skeleton } from "@ebox/ui/skeleton";

// LocationHours.dayOfWeek: 0 = Sunday. Show the week Monday first.
const DAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

// "HH:MM" (24h) -> "9:00 AM"
function formatTime(time: string) {
  const [h = 0, m = 0] = time.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${period}`;
}

function GoogleMap({
  address,
  name,
  className = "",
}: {
  address: string;
  name: string;
  className?: string;
}) {
  const mapSrc = `https://www.google.com/maps/embed/v1/place?key=${env.NEXT_PUBLIC_MAPS_EMBED_API_KEY}&q=${encodeURIComponent(address)}`;

  return (
    <div className={`overflow-hidden rounded-lg ${className}`}>
      <iframe
        width="100%"
        height="100%"
        style={{ border: 0 }}
        referrerPolicy="no-referrer-when-downgrade"
        src={mapSrc}
        allowFullScreen
        loading="lazy"
        title={`Map of ${name}`}
      />
    </div>
  );
}

export default function LocationDetailPage() {
  const params = useParams();
  const { toast } = useToast();
  const locationId = parseInt(params.id as string);

  const {
    data: location,
    isLoading,
    error,
    refetch,
  } = api.favorites.getLocationDetails.useQuery(
    { locationId },
    { enabled: !isNaN(locationId) },
  );

  const { data: favoritesLimits, refetch: refetchLimits } =
    api.favorites.getFavoritesLimits.useQuery();

  const addFavoriteMutation = api.favorites.addFavorite.useMutation({
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Location added to favorites!",
      });
      refetch();
      refetchLimits();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const removeFavoriteMutation = api.favorites.removeFavorite.useMutation({
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Location removed from favorites!",
      });
      refetch();
      refetchLimits();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const setPrimaryMutation = api.favorites.setPrimary.useMutation({
    onSuccess: () => {
      toast({
        title: "Success",
        description: "Set as primary location!",
      });
      refetch();
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  if (isNaN(locationId)) {
    return (
      <div className="container py-8">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-destructive">
            Invalid Location
          </h1>
          <p className="mt-2 text-muted-foreground">
            The location ID provided is not valid.
          </p>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="container py-8">
        <div className="grid gap-8 md:grid-cols-2">
          <div>
            <Skeleton className="mb-4 h-8 w-3/4" />
            <Skeleton className="mb-2 h-4 w-full" />
            <Skeleton className="mb-6 h-4 w-2/3" />

            <div className="space-y-4">
              <Skeleton className="h-20 w-full" />
              <Skeleton className="h-20 w-full" />
            </div>
          </div>
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (error || !location) {
    return (
      <div className="container py-8">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-destructive">
            Location Not Found
          </h1>
          <p className="mt-2 text-muted-foreground">
            The location you're looking for doesn't exist or you don't have
            access to it.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="container py-8">
      <div className="grid gap-8 md:grid-cols-2">
        <div>
          <div className="mb-4 flex items-start justify-between">
            <div className="flex-1">
              <h1 className="mb-2 text-3xl font-bold">{location.name}</h1>
              <div className="mb-4 flex items-center gap-2">
                <MapPin className="h-4 w-4 text-muted-foreground" />
                <p className="text-muted-foreground">{location.address}</p>
              </div>
            </div>

            {location.isFavorited && location.isPrimary && (
              <Badge variant="secondary" className="ml-4">
                Primary
              </Badge>
            )}
          </div>

          <div className="mb-6 grid grid-cols-2 gap-4">
            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <Package className="h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-medium">Storage Capacity</p>
                    <p className="text-2xl font-bold">
                      {location.storageCapacity}
                    </p>
                    <p className="text-xs text-muted-foreground">packages</p>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-4">
                <div className="flex items-center gap-2">
                  <MapPin className="h-5 w-5 text-primary" />
                  <div>
                    <p className="text-sm font-medium">Location Type</p>
                    <p className="text-lg font-semibold capitalize">
                      {location.locationType.toLowerCase()}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Location Actions */}
          <div className="mb-6 flex gap-2">
            {!location.isFavorited ? (
              <Button
                onClick={() => addFavoriteMutation.mutate({ locationId })}
                disabled={
                  addFavoriteMutation.isPending ||
                  favoritesLimits?.canAdd === false
                }
                title={
                  favoritesLimits?.canAdd === false
                    ? `You've reached your limit of ${favoritesLimits?.limit} favorite locations`
                    : ""
                }
              >
                <Heart className="mr-2 h-4 w-4" />
                {addFavoriteMutation.isPending
                  ? "Adding..."
                  : "Add to Favorites"}
              </Button>
            ) : (
              <>
                {!location.isPrimary && (
                  <Button
                    variant="outline"
                    onClick={() => setPrimaryMutation.mutate({ locationId })}
                    disabled={setPrimaryMutation.isPending}
                  >
                    {setPrimaryMutation.isPending
                      ? "Setting..."
                      : "Set as Primary"}
                  </Button>
                )}
                <Button
                  variant="destructive"
                  onClick={() => removeFavoriteMutation.mutate({ locationId })}
                  disabled={removeFavoriteMutation.isPending}
                >
                  <Heart className="mr-2 h-4 w-4" />
                  {removeFavoriteMutation.isPending
                    ? "Removing..."
                    : "Remove from Favorites"}
                </Button>
              </>
            )}
          </div>

          {location.hours && location.hours.length > 0 && (
            <Card className="mb-6">
              <CardHeader>
                <CardTitle className="text-lg">Hours</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                {WEEK_ORDER.map((day) => {
                  const hours = location.hours.find((h) => h.dayOfWeek === day);
                  return (
                    <div key={day} className="flex justify-between gap-4">
                      <span className="text-muted-foreground">
                        {DAY_NAMES[day]}
                      </span>
                      <span>
                        {hours?.isOpen && hours.openTime && hours.closeTime
                          ? `${formatTime(hours.openTime)} – ${formatTime(hours.closeTime)}`
                          : "Closed"}
                      </span>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </div>

        <div>
          <GoogleMap
            address={location.address}
            name={location.name}
            className="h-64 rounded-lg"
          />
        </div>
      </div>

      {location.orders && location.orders.length > 0 && (
        <div className="mt-8">
          <h2 className="mb-4 text-xl font-semibold">Your Recent Orders</h2>
          <div className="grid gap-4">
            {location.orders.map((order) => (
              <Card key={order.id}>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="break-words font-medium">
                        Order #
                        {order.vendorOrderId.startsWith("DEFAULT_")
                          ? order.id
                          : order.vendorOrderId.replace(/^#/, "")}
                      </h3>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        {/* Scanned packages have no order total (stored as -1). */}
                        {order.total >= 0 && (
                          <div className="flex items-center gap-1">
                            <DollarSign className="h-3 w-3" />
                            <span>{order.total.toFixed(2)}</span>
                          </div>
                        )}
                        {order.deliveredDate && (
                          <div className="flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            <span>
                              Delivered{" "}
                              {format(new Date(order.deliveredDate), "PPP")}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                    <Badge
                      variant={order.pickedUpAt ? "secondary" : "outline"}
                      className="shrink-0 whitespace-nowrap"
                    >
                      {order.pickedUpAt
                        ? "Picked Up"
                        : order.deliveredDate
                          ? "Ready for Pickup"
                          : "In Transit"}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
