package com.zhj.route.algorithm;

import java.util.Arrays;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class WorkOrderSeedsTest {
    @Test void fixedEndpointsAndDirectedWindows() {
        for (int n : new int[]{4, 9, 10, 27}) {
            double[][] m = new double[n][n];
            for (double[] row : m) Arrays.fill(row, 100);
            m[0][2] = m[2][1] = m[1][3] = 1;
            for (int i=3; i<n-1; i++) m[i][i+1] = 1;
            for (int[] order : WorkOrderSeeds.generate(m)) {
                assertEquals(0,order[0]);
                assertEquals(n-1,order[n-1]);
                assertEquals(n,Arrays.stream(order).distinct().count());
            }
            assertEquals(2,WorkOrderSeeds.generate(m).get(1)[1]);
        }
        assertThrows(IllegalArgumentException.class,()->WorkOrderSeeds.generate(new double[121][121]));
    }
}
