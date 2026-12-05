import { Hr, Section, Text } from "@react-email/components"
import * as React from "react"
import { Base } from "./base"
import { OrderAddressDTO, OrderDTO } from "@medusajs/framework/types"

export const ADMIN_ORDER_NOTIFICATION = "admin-order-notification"

type OrderWithSummary = OrderDTO & {
  display_id?: string | number
  summary?: { raw_current_order_total?: { value?: number } }
  shipping_total?: number
  original_shipping_total?: number
  discount_total?: number
  tax_total?: number
  billing_address?: OrderAddressDTO | null
}

export interface AdminOrderNotificationTemplateProps {
  order: OrderWithSummary
  shippingAddress?: OrderAddressDTO | null
  // Defaults to "delivery" if omitted (back-compat).
  fulfillmentType?: "pickup" | "delivery"
  adminOrderUrl: string
  // Nur für die Büro-Mail, alle optional (fehlen, wenn das Laden scheitert)
  billingAddress?: Partial<OrderAddressDTO> | null
  shippingMethods?: { name?: string | null; amount?: number | null }[]
  itemOptions?: Record<string, { title: string; value: string }[]>
  hasAccount?: boolean | null
  paymentMethod?: string | null
  preview?: string
}

export const isAdminOrderNotificationTemplateData = (
  data: unknown
): data is AdminOrderNotificationTemplateProps => {
  if (!data || typeof data !== "object") {
    return false
  }

  const payload = data as Record<string, unknown>
  return (
    typeof payload.adminOrderUrl === "string" &&
    typeof payload.order === "object" &&
    payload.order !== null
  )
}

const formatCurrency = (amount: number, currencyCode?: string) => {
  const normalizedCurrency = (currencyCode || "EUR").toUpperCase()
  return new Intl.NumberFormat("de-AT", {
    style: "currency",
    currency: normalizedCurrency,
  }).format(amount || 0)
}

type AddressLike = Partial<OrderAddressDTO> | null | undefined

const addressLines = (address: AddressLike) => {
  if (!address) {
    return []
  }
  return [
    address.company,
    `${address.first_name || ""} ${address.last_name || ""}`.trim(),
    address.address_1,
    address.address_2,
    `${address.postal_code || ""} ${address.city || ""}`.trim(),
    address.province,
    address.country_code?.toUpperCase(),
  ].filter((line): line is string => Boolean(line && String(line).trim()))
}

// Gleiche Adresse? Dann schreibt die Mail „wie Lieferadresse“ statt alles doppelt
const sameAddress = (a: AddressLike, b: AddressLike) =>
  addressLines(a).join("|").toLowerCase() === addressLines(b).join("|").toLowerCase()

const labelStyle: React.CSSProperties = {
  fontSize: "12px",
  color: "#78716c",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  margin: "0 0 4px 0",
}
const valueStyle: React.CSSProperties = { fontSize: "14px", margin: "0 0 12px 0", lineHeight: "20px" }
const headingStyle: React.CSSProperties = { fontSize: "16px", fontWeight: 600, margin: "16px 0 8px 0" }
const cellStyle: React.CSSProperties = {
  fontSize: "14px",
  padding: "8px 6px",
  borderBottom: "1px solid #e7e5e4",
  verticalAlign: "top",
}
const headCellStyle: React.CSSProperties = {
  ...cellStyle,
  fontSize: "12px",
  color: "#78716c",
  fontWeight: 600,
  textAlign: "left",
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <Text style={labelStyle}>{label}</Text>
    <Text style={valueStyle}>{children}</Text>
  </>
)

const Lines = ({ lines, empty }: { lines: string[]; empty: string }) =>
  lines.length ? (
    <>
      {lines.map((line, i) => (
        <React.Fragment key={i}>
          {line}
          {i < lines.length - 1 && <br />}
        </React.Fragment>
      ))}
    </>
  ) : (
    <>{empty}</>
  )

export const AdminOrderNotificationTemplate: React.FC<
  AdminOrderNotificationTemplateProps
> = ({
  order,
  shippingAddress,
  fulfillmentType = "delivery",
  adminOrderUrl,
  billingAddress,
  shippingMethods,
  itemOptions,
  hasAccount,
  paymentMethod,
  preview = "Neue Bestellung eingegangen",
}) => {
  const displayId = order.display_id ?? order.id
  const createdAt = new Date(order.created_at).toLocaleString("de-AT", {
    timeZone: "Europe/Vienna",
  })
  const billing = billingAddress ?? order.billing_address ?? null
  const customerAddress = shippingAddress || billing || null
  // Wie in der Mail an die Kundin: Produkte (vor Abzug) − Rabatt + Versand = Gesamtbetrag.
  // Versand vor Abzug, weil discount_total jeden Rabatt enthält, auch einen auf den Versand.
  const shippingTotal = Number(
    order.original_shipping_total ?? order.shipping_total ?? 0
  )
  const discountTotal = Number(order.discount_total || 0)
  const taxTotal = Number(order.tax_total || 0)
  const grandTotal =
    Number(order.summary?.raw_current_order_total?.value ?? order.total ?? 0)
  const currencyCode = order.currency_code || "EUR"
  const items = order.items || []
  const itemsSubtotal = items.reduce(
    (sum, item) =>
      sum + Number(item.original_total ?? Number(item.unit_price || 0) * Number(item.quantity || 1)),
    0
  )
  const pieceCount = items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)
  const methodNames = (shippingMethods || [])
    .map((m) => m?.name)
    .filter((name): name is string => Boolean(name))
  const versandartLabel =
    fulfillmentType === "pickup"
      ? "Abholung im Shop"
      : methodNames.length
        ? methodNames.join(", ")
        : "Lieferung per DPD"
  const customerName =
    `${customerAddress?.first_name || ""} ${customerAddress?.last_name || ""}`.trim() || "Unbekannt"
  const phone = shippingAddress?.phone || billing?.phone || null
  const kundentyp =
    hasAccount === true ? "Kundenkonto" : hasAccount === false ? "Gastbestellung" : null

  return (
    <Base preview={preview}>
      <Section>
        <Text style={{ fontSize: "24px", fontWeight: "600", marginBottom: "8px" }}>
          Neue Bestellung #{displayId}
        </Text>
        <Text style={{ fontSize: "14px", color: "#57534e", marginTop: 0 }}>
          Strickerei Jutta hat eine neue Bestellung erhalten.
        </Text>
      </Section>

      <Hr />

      <Section>
        <Text style={headingStyle}>Bestellung</Text>
        <Field label="Bestellnummer">#{displayId}</Field>
        <Field label="Datum">{createdAt}</Field>
        <Field label="Zahlungsart">{paymentMethod || "Online über Stripe (Details im Stripe-Dashboard)"}</Field>
      </Section>

      <Hr />

      <Section>
        <Text style={headingStyle}>Kunde</Text>
        <Field label="Name">{customerName}</Field>
        {customerAddress?.company && <Field label="Firma">{customerAddress.company}</Field>}
        <Field label="E-Mail">
          {order.email ? <a href={`mailto:${order.email}`}>{order.email}</a> : "Keine E-Mail"}
        </Field>
        <Field label="Telefon">
          {phone ? <a href={`tel:${phone.replace(/\s+/g, "")}`}>{phone}</a> : "Nicht angegeben"}
        </Field>
        {kundentyp && <Field label="Bestellt als">{kundentyp}</Field>}
      </Section>

      <Hr />

      <Section>
        <Text style={headingStyle}>Versand</Text>
        <Field label="Versandart">{versandartLabel}</Field>
        <Field label="Versandkosten">{formatCurrency(shippingTotal, currencyCode)}</Field>
        {fulfillmentType === "pickup" ? (
          <Field label="Abholung">Kunde holt im Shop ab — keine Lieferadresse.</Field>
        ) : (
          <Field label="Lieferadresse">
            <Lines lines={addressLines(shippingAddress)} empty="Keine Lieferadresse vorhanden" />
          </Field>
        )}
        <Field label="Rechnungsadresse">
          {billing && shippingAddress && fulfillmentType !== "pickup" && sameAddress(billing, shippingAddress) ? (
            "wie Lieferadresse"
          ) : (
            <Lines lines={addressLines(billing)} empty="Keine Rechnungsadresse vorhanden" />
          )}
        </Field>
      </Section>

      <Hr />

      <Section>
        <Text style={headingStyle}>
          Produkte ({pieceCount} Stück)
        </Text>
        <table width="100%" cellPadding={0} cellSpacing={0} style={{ borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={headCellStyle}>Artikel</th>
              <th style={{ ...headCellStyle, textAlign: "center" }}>Menge</th>
              <th style={{ ...headCellStyle, textAlign: "right" }}>Einzelpreis</th>
              <th style={{ ...headCellStyle, textAlign: "right" }}>Summe</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const quantity = Number(item.quantity || 1)
              const lineTotal = Number(item.original_total ?? Number(item.unit_price || 0) * quantity)
              const unitPrice = Number(item.unit_price ?? lineTotal / quantity)
              const options = itemOptions?.[item.id] || []
              const productName = item.product_title || item.title
              const variantText = options.length
                ? options.map((o) => (o.title ? `${o.title}: ${o.value}` : o.value)).join(" · ")
                : item.variant_title && item.variant_title !== productName
                  ? item.variant_title
                  : null
              return (
                <tr key={item.id}>
                  <td style={cellStyle}>
                    <strong>{productName}</strong>
                    {variantText && (
                      <>
                        <br />
                        <span style={{ fontSize: "14px" }}>{variantText}</span>
                      </>
                    )}
                    {item.variant_sku && (
                      <>
                        <br />
                        <span style={{ fontSize: "12px", color: "#78716c" }}>Art.-Nr.: {item.variant_sku}</span>
                      </>
                    )}
                  </td>
                  <td style={{ ...cellStyle, textAlign: "center" }}>{quantity}</td>
                  <td style={{ ...cellStyle, textAlign: "right", whiteSpace: "nowrap" }}>
                    {formatCurrency(unitPrice, currencyCode)}
                  </td>
                  <td style={{ ...cellStyle, textAlign: "right", whiteSpace: "nowrap" }}>
                    {formatCurrency(lineTotal, currencyCode)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Section>

      <Section>
        <Text style={{ ...valueStyle, marginTop: "16px" }}>
          <strong>Zwischensumme:</strong> {formatCurrency(itemsSubtotal, currencyCode)}
        </Text>
        {discountTotal > 0 && (
          <Text style={valueStyle}><strong>Rabatt:</strong> −{formatCurrency(discountTotal, currencyCode)}</Text>
        )}
        <Text style={valueStyle}><strong>Versand:</strong> {formatCurrency(shippingTotal, currencyCode)}</Text>
        <Text style={{ ...valueStyle, fontSize: "16px" }}>
          <strong>Gesamtbetrag: {formatCurrency(grandTotal, currencyCode)}</strong>
        </Text>
        {/* Die MwSt. ist im Gesamtbetrag enthalten, kein Aufschlag: darum unter dem Gesamtbetrag
            und nur, wenn die Bestellung eine Steuer gespeichert hat. */}
        {taxTotal > 0 && (
          <Text style={valueStyle}>darin enthaltene MwSt.: {formatCurrency(taxTotal, currencyCode)}</Text>
        )}
      </Section>

      <Hr />

      <Section>
        <Text>
          <a href={adminOrderUrl}>Bestellung im Medusa Admin ansehen</a>
        </Text>
      </Section>
    </Base>
  )
}

export default AdminOrderNotificationTemplate
