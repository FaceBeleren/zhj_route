package com.zhj.route.algorithm;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Optional cost per kilogram. Missing weights are estimated on request-local copies. */
public final class InsertionEvaluation {
    private InsertionEvaluation() {}

    public static boolean weighted(Map<String, Object> request) {
        return "PER_KG".equals(request.get("insertionEvaluation"));
    }

    public static double score(double increase, RoutePoint point, boolean weighted) {
        Double weight = point.getEstimatedWeightKg();
        return weighted ? (weight != null && weight > 0 ? increase / weight : Double.POSITIVE_INFINITY) : increase;
    }

    public static void fillWeights(List<Map<String, Object>> rows, Map<String, Object> request) {
        if (!weighted(request)) return;
        Object configuredValue = request.get("missingWeightKg");
        if (configuredValue != null && !String.valueOf(configuredValue).trim().isEmpty() && !(number(configuredValue) > 0)) {
            throw new IllegalArgumentException("缺失重量补值必须大于0，单位kg");
        }
        List<Double> known = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            if (anchor(row) || !selected(row, request)) continue;
            double weight = number(row.get("estimatedWeightKg"));
            if (!(weight > 0)) {
                double volume = number(row.get("estimatedVolumeLiter"));
                if (!(volume > 0)) {
                    for (String bucket : String.valueOf(row.get("containerInfo")).split(",")) {
                        String[] parts = bucket.split("/");
                        if (parts.length == 2) volume += Math.max(0D, number(parts[0])) * Math.max(0D, number(parts[1]));
                    }
                }
                double litersPerTon = number(row.get("litersPerTon"));
                double density = number(request.get("garbageDensityKgM3"));
                if (volume > 0 && (density > 0 || litersPerTon > 0)) {
                    weight = density > 0 ? volume / 1000D * density : volume / litersPerTon * 1000D;
                    row.put("estimatedVolumeLiter", volume);
                    row.put("estimatedWeightKg", weight);
                    row.put("weightSource", "VOLUME_ESTIMATE");
                }
            }
            if (weight > 0) known.add(weight);
        }
        Collections.sort(known);
        double configured = number(request.get("missingWeightKg"));
        double fallback = configured > 0 ? configured : known.isEmpty() ? 0D
                : known.get(known.size() / 2) / 2D + known.get((known.size() - 1) / 2) / 2D;
        for (Map<String, Object> row : rows) {
            if (!anchor(row) && selected(row, request) && !(number(row.get("estimatedWeightKg")) > 0) && fallback > 0) {
                row.put("estimatedWeightKg", fallback);
                row.put("weightSource", "MISSING_WEIGHT_ESTIMATE");
            }
        }
    }

    private static boolean anchor(Map<String, Object> row) {
        return "ANCHOR".equals(row.get("weightSource")) || "START".equals(row.get("role"))
                || "END".equals(row.get("role")) || "VIA".equals(row.get("role"))
                || number(row.get("facilityId")) == -1D || number(row.get("facilityId")) == -2D;
    }

    private static boolean selected(Map<String, Object> row, Map<String, Object> request) {
        Object ids = request.get("facilityIds");
        return !(ids instanceof java.util.Collection) || ((java.util.Collection<?>) ids).isEmpty()
                || ((java.util.Collection<?>) ids).stream().anyMatch(id -> String.valueOf(id).equals(String.valueOf(row.get("facilityId"))));
    }

    private static double number(Object value) {
        try {
            double number = Double.parseDouble(String.valueOf(value));
            return Double.isFinite(number) ? number : 0D;
        } catch (NumberFormatException ex) {
            return 0D;
        }
    }
}
