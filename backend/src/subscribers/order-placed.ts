import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils'
import { INotificationModuleService, IOrderModuleService, Logger } from '@medusajs/framework/types'
import { EmailTemplates } from '../modules/email-notifications/templates'
import { SubscriberArgs, type SubscriberConfig } from "@medusajs/framework"
import { BACKEND_URL } from '../lib/constants'
import { isPickupOrder } from '../lib/is-pickup'
import { PICKUP_LOCATION, type FulfillmentType } from '../lib/pickup-info'
import { getOrderPaymentMethodWorkflow } from '../workflows/get-order-payment-method'

export default async function orderPlacedHandler({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const logger = container.resolve("logger") as Logger
  const notificationModuleService: INotificationModuleService = container.resolve(Modules.NOTIFICATION)
  const orderModuleService: IOrderModuleService = container.resolve(Modules.ORDER)
  const adminNotificationEmail =
    process.env.ADMIN_NOTIFICATION_EMAIL?.trim() || "office@strickerei-jutta.at"
  const adminBaseUrl =
    process.env.MEDUSA_ADMIN_URL?.trim() || `${BACKEND_URL}/app`
  
  logger.info(`[OrderPlaced] Processing order: ${data.id}`)

  try {
    // Bestellung mit Summen laden. retrieveOrder ohne Summenfelder liefert weder
    // Versand noch Rabatt, die Zeilen in den Mails gingen dann nicht auf.
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const {
      data: [orderWithTotals],
    } = await query.graph({
      entity: 'order',
      fields: [
        'id',
        'display_id',
        'email',
        'currency_code',
        'created_at',
        'total',
        'tax_total',
        'discount_total',
        'shipping_total',
        'original_shipping_total',
        'summary',
        'items.*',
        'shipping_address.*',
      ],
      filters: { id: data.id },
    })
    if (!orderWithTotals) {
      throw new Error(`Order ${data.id} not found`)
    }
    // query.graph liefert Beträge und Mengen als BigNumber-Objekte. Die Vorlagen
    // brauchen einfache Zahlen, sonst bricht das Rendern der Mail ab.
    const order = JSON.parse(JSON.stringify(orderWithTotals))
    logger.debug(`[OrderPlaced] Order data loaded for order ${data.id}`)
    
    // Null-check for shipping_address (e.g., digital products may not have one)
    if (!order.shipping_address?.id) {
      logger.warn(`[OrderPlaced] No shipping address for order ${data.id}, using billing address or skipping`)
    }
    
    const shippingAddress = order.shipping_address?.id
      ? await (orderModuleService as any).orderAddressService_.retrieve(order.shipping_address.id)
      : order.shipping_address || null
    logger.debug(`[OrderPlaced] Shipping address loaded`)

    // Detect pickup vs delivery via the order's shipping methods (same
    // discriminator approach as the admin UI in 313e0e9).
    const isPickup = await isPickupOrder(container, data.id)
    const fulfillmentType: FulfillmentType = isPickup ? "pickup" : "delivery"
    const pickupLocation = isPickup ? PICKUP_LOCATION : undefined
    logger.info(
      `[OrderPlaced] Order ${data.id} classified as ${fulfillmentType}`
    )

    // Customer confirmation in its own try, so a failed send (Resend now
    // reports those as errors) does not also skip the admin notification
    try {
      await notificationModuleService.createNotifications({
        to: order.email,
        channel: 'email',
        template: EmailTemplates.ORDER_PLACED,
        data: {
          emailOptions: {
            replyTo: 'office@strickerei-jutta.at',
            subject: 'Ihre Bestellung wurde aufgegeben.'
          },
          order,
          shippingAddress,
          fulfillmentType,
          pickupLocation,
          preview: 'Vielen Dank für die Bestellung!'
        }
      })
      logger.info(`[OrderPlaced] Order confirmation sent successfully for order ${data.id}`)
    } catch (error) {
      logger.error(`[OrderPlaced] Order confirmation email FAILED for order ${data.id}:`, error)
    }

    // Zusatzdaten nur für die Büro-Mail (Rechnungsadresse, Versandart, Größe/Farbe,
    // Zahlungsart). Jeweils eigener try: Fehlt etwas, geht die Mail trotzdem raus.
    const adminDetails = await loadAdminOrderDetails(container, data.id, logger)

    // FIX: Send an additional admin notification without altering customer confirmation flow.
    await notificationModuleService.createNotifications({
      to: adminNotificationEmail,
      from: adminNotificationEmail,
      channel: "email",
      template: EmailTemplates.ADMIN_ORDER_NOTIFICATION,
      data: {
        emailOptions: {
          replyTo: adminNotificationEmail,
          subject: `Neue Bestellung #${order.display_id} - Strickerei Jutta`,
        },
        order,
        shippingAddress,
        fulfillmentType,
        ...adminDetails,
        adminOrderUrl: `${adminBaseUrl}/orders/${order.id}`,
        preview: `Neue Bestellung #${order.display_id}`,
      },
    })
    logger.info(`[OrderPlaced] Admin notification sent successfully for order ${data.id}`)
  } catch (error) {
    logger.error(`[OrderPlaced] Error sending order confirmation notification for order ${data.id}:`, error)
    // Don't throw - subscribers should never throw errors
  }
}

type AdminOrderDetails = {
  billingAddress?: Record<string, unknown> | null
  shippingMethods?: { name?: string | null; amount?: number | null }[]
  itemOptions?: Record<string, { title: string; value: string }[]>
  hasAccount?: boolean | null
  paymentMethod?: string | null
}

async function loadAdminOrderDetails(
  container: SubscriberArgs<{ id: string }>['container'],
  orderId: string,
  logger: Logger
): Promise<AdminOrderDetails> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const details: AdminOrderDetails = {}

  try {
    const {
      data: [order],
    } = await query.graph({
      entity: 'order',
      fields: [
        'id',
        'billing_address.*',
        'shipping_methods.name',
        'shipping_methods.amount',
        'customer.has_account',
      ],
      filters: { id: orderId },
    })
    const plain = order ? JSON.parse(JSON.stringify(order)) : null
    details.billingAddress = plain?.billing_address ?? null
    details.shippingMethods = plain?.shipping_methods ?? []
    details.hasAccount = plain?.customer?.has_account ?? null
  } catch (error) {
    logger.warn(`[OrderPlaced] Rechnungsadresse/Versandart für ${orderId} nicht geladen: ${(error as Error)?.message}`)
  }

  // Größe, Farbe … mit Namen der Option („Größe: M“). Ohne sie zeigt die Mail variant_title.
  try {
    const {
      data: [order],
    } = await query.graph({
      entity: 'order',
      fields: ['id', 'items.id', 'items.variant.options.value', 'items.variant.options.option.title'],
      filters: { id: orderId },
    })
    const itemOptions: Record<string, { title: string; value: string }[]> = {}
    for (const item of (order?.items ?? []) as any[]) {
      const options = ((item?.variant?.options ?? []) as any[])
        .filter((o) => o?.value)
        .map((o) => ({ title: String(o?.option?.title ?? ''), value: String(o.value) }))
      if (item?.id && options.length) {
        itemOptions[item.id] = options
      }
    }
    details.itemOptions = itemOptions
  } catch (error) {
    logger.warn(`[OrderPlaced] Variantenoptionen für ${orderId} nicht geladen: ${(error as Error)?.message}`)
  }

  try {
    const { result } = await getOrderPaymentMethodWorkflow(container).run({
      input: { order_id: orderId },
    })
    details.paymentMethod = result?.label ?? null
  } catch (error) {
    logger.warn(`[OrderPlaced] Zahlungsart für ${orderId} nicht ermittelt: ${(error as Error)?.message}`)
  }

  return details
}

export const config: SubscriberConfig = {
  event: 'order.placed'
}