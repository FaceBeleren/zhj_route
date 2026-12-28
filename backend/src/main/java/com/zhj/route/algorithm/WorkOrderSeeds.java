package com.zhj.route.algorithm;

import java.util.ArrayList;
import java.util.List;
import java.util.stream.IntStream;

/** 使用已有有向道路矩阵生成候选。位置索引表示访问，重复到访也保留。 */
public final class WorkOrderSeeds {
    private WorkOrderSeeds() {}

    public static List<int[]> generate(double[][] roads) {
        int n = roads.length;
        if (n < 4 || n > 120) throw new IllegalArgumentException("区间长度无效");
        List<RoutePoint> points = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            if (roads[i] == null || roads[i].length != n) throw new IllegalArgumentException("道路矩阵不完整");
            for (double m : roads[i]) {
                if (!Double.isFinite(m) || m < 0) throw new IllegalArgumentException("道路距离无效");
            }
            points.add(new RoutePoint((long)i, "", null, null, i, null, null, null, null, null, null));
        }
        int[] insertion = new SingleRouteOptimizer().optimize(points,
                (a,b) -> roads[a.getOriginalOrder()][b.getOriginalOrder()])
                .getOptimizedPoints().stream().mapToInt(RoutePoint::getOriginalOrder).toArray();
        List<int[]> orders = new ArrayList<>();
        orders.add(insertion);
        orders.add(refine(roads, IntStream.range(0,n).toArray()));
        orders.add(refine(roads, insertion.clone()));
        return orders;
    }

    // 两端为相邻锚点，每次精排中间至多七站。相邻窗口重叠，最后一个窗口覆盖尾部。
    private static int[] refine(double[][] roads, int[] order) {
        int size = Math.min(9, order.length);
        boolean[] fixed = new boolean[size];
        fixed[0] = fixed[size - 1] = true;
        ExactRouteOptimizer solver = new ExactRouteOptimizer();
        for (int start = 0; ; start = Math.min(start + 3, order.length - size)) {
            double[][] local = new double[size][size];
            for (int i = 0; i < size; i++)
                for (int j = 0; j < size; j++)
                    local[i][j] = roads[order[start+i]][order[start+j]];
            int[] result = solver.optimize(local, fixed).getOrder();
            int[] before = order.clone();
            for (int i = 1; i < size - 1; i++) order[start+i] = before[start+result[i]];
            if (start + size == order.length) return order;
        }
    }
}
